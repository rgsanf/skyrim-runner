"""Turns treadmill readings into runs. Pure logic: no Bluetooth, files or HTTP.

The console sends packets only while the belt moves, so silence means the belt is
stopped (pause and stop look the same). A run ends when it has been silent for
pause_end_s with no combat seen by tick() during that time, or at once through end_now()
(the app calls it when the game exits cleanly or the console is switched off).
"""
import bisect
from dataclasses import dataclass, field
from typing import List, Optional, Tuple, Union

from .ftms import TreadmillReading

SILENCE_S = 3.0          # no reading for longer than this means the belt stopped
MAX_INTERVAL_S = 3.0     # cap on one moving interval when integrating
COUNTERS = (("distance", "distance_m"), ("elapsed", "elapsed_s"), ("kcal", "kcal"))
KMH_PER_MPH = 1.609344
M_PER_MI = 1609.344
FT_PER_M = 3.28084
HR_RANGE = (30, 250)
_EPS = 1e-6


@dataclass
class FinishedRun:
    started_at: float
    ended_at: float
    duration_s: float
    distance_mi: float
    incline_avg: float
    climb_ft: float
    calories: Optional[int]
    avg_hr: Optional[int]
    samples: List[Tuple[float, float, float]]
    combat_extended: bool


@dataclass
class RunStarted:
    t: float


@dataclass
class Paused:
    t: float


@dataclass
class Resumed:
    t: float


@dataclass
class RunEnded:
    run: FinishedRun


BeltEvent = Union[RunStarted, Paused, Resumed, RunEnded]


@dataclass
class _Run:
    first_moving_t: float
    timeline: list = field(default_factory=list)   # (t, speed_mph, incline_pct), sorted by t
    dist_counter_m: float = 0.0
    dist_integrated_m: float = 0.0
    dist_counter_seen: bool = False
    climb_counter_ft: float = 0.0
    climb_integrated_ft: float = 0.0
    elapsed_s: float = 0.0
    elapsed_seen: bool = False
    moving_s: float = 0.0
    incline_weighted: float = 0.0
    kcal: int = 0
    kcal_seen: bool = False
    hr: list = field(default_factory=list)
    backdated_start: Optional[float] = None


class BeltTracker:
    def __init__(self, pause_end_s: float = 300, baseline: Optional[dict] = None):
        """baseline: console counters already counted elsewhere (counter_baseline() of an
        earlier tracker), so a console workout that is still going isn't counted twice."""
        self.pause_end_s = pause_end_s
        self._last = {"distance": None, "elapsed": None, "kcal": None}
        for kind, key in COUNTERS:
            v = (baseline or {}).get(key)
            if isinstance(v, int) and not isinstance(v, bool) and v >= 0:
                self._last[kind] = v
        self._speed = 0.0
        self._incline = 0.0
        self._last_t: Optional[float] = None       # time of the latest reading
        self._last_moving_t: Optional[float] = None
        self._moving = False
        self._prev: Optional[Tuple[float, float, float]] = None  # (t, kmh, incline) in this stretch
        self._run: Optional[_Run] = None
        self._combat_t: Optional[float] = None     # latest combat tick in the current pause

    # ----- public -----

    @property
    def run_open(self) -> bool:
        return self._run is not None

    @property
    def run_started_at(self) -> Optional[float]:
        """When the open run's first moving reading arrived (None when no run is open)."""
        return self._run.first_moving_t if self._run is not None else None

    def snapshot(self) -> Optional[FinishedRun]:
        """The open run as if it ended now, at its last moving reading. Changes nothing."""
        return self._finished() if self._run is not None else None

    def counter_baseline(self) -> dict:
        return {key: self._last[kind] for kind, key in COUNTERS}

    def end_now(self, t: float) -> List[BeltEvent]:
        """End an open, paused run at once (RunEnded at its last moving reading). No-op when
        no run is open or the belt is moving."""
        events: List[BeltEvent] = []
        if self._run is None:
            return events
        if self._moving and self._last_t is not None and t - self._last_t > SILENCE_S:
            self._pause(events)
        if not self._moving:
            events.append(self._end())
        return events

    def feed(self, r: TreadmillReading) -> List[BeltEvent]:
        events: List[BeltEvent] = []
        if r.speed_kmh is not None:
            self._speed = r.speed_kmh
        if r.incline_pct is not None:
            self._incline = r.incline_pct

        if self._moving and self._last_t is not None and r.t - self._last_t > SILENCE_S:
            self._pause(events)

        moving = self._speed > 0
        if moving:
            if self._run is not None and not self._moving:
                if self._due(r.t):
                    events.append(self._end())
                else:
                    events.append(Resumed(r.t))
                    self._combat_t = None
            if self._run is None:
                self._run = _Run(first_moving_t=r.t)
                events.append(RunStarted(r.t))
            self._moving = True
        elif self._moving:
            self._pause(events)

        self._apply_counters(r)

        run = self._run
        if run is not None:
            mph = self._speed / KMH_PER_MPH if moving else 0.0
            run.timeline.append((r.t, mph, self._incline))
            if r.hr is not None and HR_RANGE[0] <= r.hr <= HR_RANGE[1]:
                run.hr.append(r.hr)
        if moving:
            if run is not None and self._prev is not None:
                self._integrate(run, r.t)
            self._prev = (r.t, self._speed, self._incline)
            self._last_moving_t = r.t
        else:
            self._prev = None
        self._last_t = r.t
        return events

    def disconnected(self, t: float) -> List[BeltEvent]:
        events: List[BeltEvent] = []
        if self._moving:
            self._pause(events)
        return events

    def tick(self, t: float, in_combat: bool) -> List[BeltEvent]:
        events: List[BeltEvent] = []
        if self._run is None:
            return events
        if self._moving and self._last_t is not None and t - self._last_t > SILENCE_S:
            self._pause(events)
        if self._moving:
            return events
        if in_combat:
            self._combat_t = t
        if self._due(t):
            events.append(self._end())
        return events

    # ----- internals -----

    def _pause(self, events):
        t = self._last_moving_t
        self._moving = False
        self._prev = None
        self._combat_t = None
        if self._run is not None:
            _, _, inc = self._run.timeline[-1]
            self._run.timeline.append((t + _EPS, 0.0, inc))
        events.append(Paused(t))

    def _combat_in_pause(self) -> Optional[float]:
        if self._combat_t is not None and self._combat_t > self._last_moving_t:
            return self._combat_t
        return None

    def _due(self, t: float) -> bool:
        combat = self._combat_in_pause()
        ref = self._last_moving_t if combat is None else max(self._last_moving_t, combat)
        return t - ref >= self.pause_end_s

    def _delta(self, kind: str, v: Optional[int]) -> Optional[int]:
        if v is None:
            return None
        last = self._last[kind]
        self._last[kind] = v
        if last is None or v < last:
            return v
        return v - last

    def _apply_counters(self, r: TreadmillReading):
        baseline_missing = self._last["elapsed"] is None
        d_dist = self._delta("distance", r.distance_m)
        d_el = self._delta("elapsed", r.elapsed_s)
        d_kcal = self._delta("kcal", r.kcal)
        run = self._run
        if run is None:
            return
        if d_dist is not None:
            run.dist_counter_seen = True
            run.dist_counter_m += d_dist
            run.climb_counter_ft += d_dist * FT_PER_M * self._incline / 100
        if d_el is not None:
            if baseline_missing and not run.elapsed_seen:
                run.backdated_start = r.t - r.elapsed_s
            run.elapsed_seen = True
            run.elapsed_s += d_el
        if d_kcal is not None:
            run.kcal_seen = True
            run.kcal += d_kcal

    def _integrate(self, run: _Run, t: float):
        pt, pkmh, pinc = self._prev
        dt = min(t - pt, MAX_INTERVAL_S)
        if dt <= 0:
            return
        run.moving_s += dt
        run.incline_weighted += pinc * dt
        metres = pkmh / 3.6 * dt
        run.dist_integrated_m += metres
        run.climb_integrated_ft += metres * FT_PER_M * pinc / 100

    def _end(self) -> RunEnded:
        finished = self._finished()
        self._run = None
        self._moving = False
        self._prev = None
        self._combat_t = None
        return RunEnded(finished)

    def _finished(self) -> FinishedRun:
        run = self._run
        ended_at = self._last_moving_t
        started_at = run.first_moving_t
        if run.backdated_start is not None:
            started_at = min(started_at, run.backdated_start)

        counter = run.dist_counter_seen
        metres = run.dist_counter_m if counter else run.dist_integrated_m
        climb = run.climb_counter_ft if counter else run.climb_integrated_ft
        duration = run.elapsed_s if run.elapsed_seen else run.moving_s
        if run.moving_s > 0:
            incline_avg = run.incline_weighted / run.moving_s
        else:
            incline_avg = run.timeline[0][2]
        avg_hr = round(sum(run.hr) / len(run.hr)) if run.hr else None

        times = [e[0] for e in run.timeline]
        samples = []
        n = int(ended_at - started_at)
        for k in range(n + 1):
            s = started_at + k
            i = max(bisect.bisect_right(times, s) - 1, 0)
            _, mph, inc = run.timeline[i]
            samples.append((s, mph, inc))

        return FinishedRun(
            started_at=started_at,
            ended_at=ended_at,
            duration_s=float(duration),
            distance_mi=metres / M_PER_MI,
            incline_avg=incline_avg,
            climb_ft=climb,
            calories=run.kcal if run.kcal_seen else None,
            avg_hr=avg_hr,
            samples=samples,
            combat_extended=self._combat_in_pause() is not None,
        )
