"""Join one finished treadmill run with the game's position samples into the
TrackedRunUpload v1 payload (formats section 4). Pure: no I/O."""
import bisect
import math
from collections import Counter
from datetime import datetime, timezone

from .belt import FinishedRun
from .gamelog import (
    COMBAT, DEAD, LOADING, MOUNTED, ON_MAP_WS, PAUSED, SITTING, GameSession, Sample,
)

_EXCLUDED = PAUSED | LOADING | MOUNTED | SITTING | DEAD
_GAP_S = 5.0
_JUMP_UNITS = 2000
_XY_MAX = 400_000
_Z_MAX = 100_000
_MAX_TRACK_POINTS = 30_000
_MAX_SERIES = 30_000
_MAX_FIGHTS = 500
_COUNT_MAX = 10_000
_FIGHT_SLACK_S = 2.0
_MIN_FIGHT_S = 5.0
_MAX_FOES = 50          # kinds of foe per fight the site accepts
END_SLACK_S = 60        # the site accepts fight times up to the run's span + 60 s


def _clamp(v, lo, hi):
    return max(lo, min(hi, v))


def _utc(epoch):
    return datetime.fromtimestamp(epoch, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _drawable(s: Sample) -> bool:
    return s.ws in ON_MAP_WS and not (s.f & _EXCLUDED)


def _in_world(s: Sample) -> bool:
    return abs(s.x) <= _XY_MAX and abs(s.y) <= _XY_MAX and abs(s.z) <= _Z_MAX


def _series(run: FinishedRun):
    steps = int((run.ended_at - run.started_at) // 5) + 1
    steps = min(steps, _MAX_SERIES)
    times = [s[0] for s in run.samples]
    speed, incline = [], []
    for k in range(steps):
        i = bisect.bisect_right(times, run.started_at + 5 * k) - 1
        _, sp, inc = run.samples[max(i, 0)] if run.samples else (0, 0.0, 0.0)
        speed.append(round(_clamp(sp, 0, 30), 2))
        incline.append(round(_clamp(inc, 0, 15), 1))
    return {"stepSec": 5, "speedMph": speed, "inclinePct": incline}


def _track(kept, loads, rel):
    pieces, cur, prev = [], [], None
    for s in kept:
        ok = _drawable(s) and _in_world(s)
        broke = not ok
        if ok and prev is not None:
            broke = (
                s.t - prev.t > _GAP_S
                or any(prev.t < lt <= s.t for lt in loads)
                or math.hypot(s.x - prev.x, s.y - prev.y) > _JUMP_UNITS
            )
        if broke and cur:
            pieces.append(cur)
            cur = []
        if ok:
            cur.append([rel(s.t), int(s.x), int(s.y), int(s.z)])
        prev = s
    if cur:
        pieces.append(cur)
    pieces = [p for p in pieces if len(p) >= 2]

    def thin(k):
        out = []
        for p in pieces:
            q = p[::k]
            if q[-1] is not p[-1]:
                q.append(p[-1])
            out.append(q)
        return out

    total = sum(len(p) for p in pieces)
    if total > _MAX_TRACK_POINTS:
        k = math.ceil(total / _MAX_TRACK_POINTS)
        thinned = thin(k)
        while sum(len(p) for p in thinned) > _MAX_TRACK_POINTS and k < max(len(p) for p in pieces):
            k += 1
            thinned = thin(k)
        pieces, kept_total = [], 0
        for p in thinned:  # still too many (all pieces at their 2-point floor): drop from the end
            if kept_total + len(p) > _MAX_TRACK_POINTS:
                break
            pieces.append(p)
            kept_total += len(p)
    return pieces


def _fights(game: GameSession, run: FinishedRun, rel, span_s):
    combat = sorted((s for s in game.samples if s.f & COMBAT), key=lambda s: s.t)
    groups = []
    for s in combat:
        if groups and s.t - groups[-1][-1].t < _GAP_S:
            groups[-1].append(s)
        else:
            groups.append([s])

    kills = sorted(game.kills, key=lambda k: k.t)   # by time only: a name never orders kills
    kill_times = [k.t for k in kills]
    hits = sorted(game.hits)
    used_k, used_h = set(), set()

    def take(events, used, start, end):
        """Indexes of the events in this fight's window not already counted in an earlier one."""
        taken = []
        lo = bisect.bisect_left(events, start - _FIGHT_SLACK_S)
        for i in range(lo, len(events)):
            if events[i] > end + _FIGHT_SLACK_S:
                break
            if i not in used:
                used.add(i)
                taken.append(i)
        return taken

    out = []
    for g in groups:
        start, end = g[0].t, g[-1].t
        taken_k = take(kill_times, used_k, start, end)
        nk = len(taken_k)
        nh = len(take(hits, used_h, start, end))
        if end - start < _MIN_FIGHT_S and nk == 0 and nh == 0:
            continue
        # A fight that starts just after the last step (the belt stopped for an enemy) is
        # part of the run: keep fights starting up to the site's 60 s slack.
        start_sec = rel(start)
        if not run.started_at <= start <= run.ended_at + END_SLACK_S:
            continue
        if start_sec > span_s + END_SLACK_S:
            continue
        first = g[0]
        fight = {
            "startSec": start_sec,
            "endSec": max(start_sec, min(rel(end), span_s + END_SLACK_S)),
            "x": int(_clamp(first.x, -_XY_MAX, _XY_MAX)),
            "y": int(_clamp(first.y, -_XY_MAX, _XY_MAX)),
            "z": int(_clamp(first.z, -_Z_MAX, _Z_MAX)),
            "onMap": _drawable(first),
            "kills": min(nk, _COUNT_MAX),
            "hits": min(nh, _COUNT_MAX),
        }
        foes = _foes([kills[i].name for i in taken_k], fight["kills"])
        if foes:
            fight["foes"] = foes
        out.append(fight)
    return out[:_MAX_FIGHTS]


def _foes(names, kills):
    """Named kills as [{"name", "n"}], most first then by name, at most 50 kinds; [] when none
    is named, or if they'd add up to more than the fight's (capped) kills."""
    counts = Counter(n for n in names if n is not None)
    foes = [{"name": name, "n": n} for name, n in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))]
    foes = foes[:_MAX_FOES]
    return foes if sum(f["n"] for f in foes) <= kills else []


def build_upload(run: FinishedRun, game: GameSession, run_id: str, tz):
    """The upload dict, or None for a run the site would refuse (no distance or no time).
    `run_id` is the PUT url's id; it is not part of the body."""
    if round(run.distance_mi, 2) == 0 or round(run.duration_s) < 1:
        return None

    base = math.floor(run.started_at)
    started = base
    ended = math.ceil(run.ended_at)
    span_s = ended - started

    def rel(t):
        return max(0, int(round(t - base)))

    kept = sorted(
        (s for s in game.samples if run.started_at <= s.t <= run.ended_at),
        key=lambda s: s.t,
    )
    local_date = datetime.fromtimestamp(run.started_at, tz).date()  # tz None: system zone

    up = {
        "v": 1,
        "date": local_date.isoformat(),
        "startedAt": _utc(started),
        "endedAt": _utc(ended),
        "durationSec": int(_clamp(round(run.duration_s), 1, 86400)),
        "distanceMi": round(run.distance_mi, 2),
        "inclinePct": round(_clamp(run.incline_avg, 0, 15), 1),
        "climbFt": max(0, int(round(run.climb_ft))),
    }
    if run.calories is not None:
        up["calories"] = int(_clamp(run.calories, 0, 10000))
    up["series"] = _series(run)
    up["track"] = _track(kept, sorted(game.loads), rel)
    up["fights"] = _fights(game, run, rel, span_s)
    return up
