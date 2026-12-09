"""open-run.json: the open run as it stands, so a run survives the helper stopping early.

Ryan's usual finish is: stop the belt, switch the console off, quit Skyrim, shut the PC down,
often inside the 5 minutes a pause may last. The app saves this file on every Paused event
and every 60 s while a run is open, deletes it once the run is safely in the outbox, and at
the next launch finishes a run it finds here like any other (same upload id, so a run that
did reach the site is replaced, never doubled).

    {"v": 1, "saved_at": <epoch s>, "id": "<upload id>",
     "run": <FinishedRun as a dict, as if it ended at its last moving reading>,
     "counters": {"distance_m": .., "elapsed_s": .., "kcal": ..}}
"""
import dataclasses
import json
import logging
import math
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Optional

from .belt import FinishedRun

log = logging.getLogger("srhelper")

NAME = "open-run.json"
EVERY_S = 60                 # save at least this often while a run is open
FRESH_S = 6 * 3600           # a younger checkpoint's counters seed the next tracker
_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
_NUMBERS = ("started_at", "ended_at", "duration_s", "distance_mi", "incline_avg", "climb_ft")
_COUNTERS = ("distance_m", "elapsed_s", "kcal")


class Malformed(ValueError):
    def __init__(self, why: str, saved_at: Optional[float] = None):
        super().__init__(why)
        self.saved_at = saved_at


@dataclass
class Saved:
    id: Optional[str]                 # None if missing or not a UUID: the app picks a new one
    run: FinishedRun
    counters: dict
    saved_at: Optional[float]

    def fresh(self, now: float) -> bool:
        return self.saved_at is not None and now - self.saved_at < FRESH_S


def path(tracker_dir) -> Path:
    return Path(tracker_dir) / NAME


def save(tracker_dir, run_id: str, run: FinishedRun, counters: dict, now: float) -> None:
    """Atomic: a temp file, then a rename."""
    data = {"v": 1, "saved_at": now, "id": run_id, "run": dataclasses.asdict(run),
            "counters": counters}
    p = path(tracker_dir)
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_name(NAME + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, p)


def delete(tracker_dir) -> None:
    path(tracker_dir).unlink(missing_ok=True)


def _num(v) -> bool:
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return False
    try:
        return math.isfinite(v)
    except OverflowError:
        return False


def _whole(v) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def _run(d) -> FinishedRun:
    if not isinstance(d, dict):
        raise ValueError("not an object")
    nums = {}
    for k in _NUMBERS:
        if not _num(d.get(k)):
            raise ValueError(k)
        nums[k] = float(d[k])
    if nums["ended_at"] < nums["started_at"]:
        raise ValueError("ended_at")
    if d.get("calories") is not None and not _whole(d.get("calories")):
        raise ValueError("calories")
    # A checkpoint from before heart rate was dropped may carry "avg_hr": it's ignored.
    samples = d.get("samples")
    if not isinstance(samples, list) or not all(
            isinstance(x, list) and len(x) == 3 and all(_num(v) for v in x) for x in samples):
        raise ValueError("samples")
    if not isinstance(d.get("combat_extended"), bool):
        raise ValueError("combat_extended")
    return FinishedRun(**nums, calories=d.get("calories"),
                       samples=[tuple(float(v) for v in x) for x in samples],
                       combat_extended=d["combat_extended"])


def _counters(d) -> dict:
    d = d if isinstance(d, dict) else {}
    return {k: d.get(k) if _whole(d.get(k)) and d.get(k) >= 0 else None for k in _COUNTERS}


def load(tracker_dir) -> Optional[Saved]:
    """The checkpoint, or None if there is none. Raises Malformed if it can't be used and
    OSError if it can't be read. Never puts file text into an exception."""
    try:
        raw = path(tracker_dir).read_bytes()
    except FileNotFoundError:
        return None
    try:
        data = json.loads(raw.decode("utf-8"))
    except (ValueError, RecursionError) as e:
        raise Malformed(f"not JSON: {type(e).__name__}") from None
    if not isinstance(data, dict):
        raise Malformed("not a JSON object")
    saved_at = float(data["saved_at"]) if _num(data.get("saved_at")) else None
    if data.get("v") != 1:
        raise Malformed("unknown version", saved_at)
    try:
        run = _run(data.get("run"))
    except ValueError as e:
        raise Malformed(f"bad run field: {e}", saved_at) from None
    run_id = data.get("id")
    run_id = run_id if isinstance(run_id, str) and _UUID.match(run_id) else None
    return Saved(run_id, run, _counters(data.get("counters")), saved_at)


def quarantine(tracker_dir, saved_at: Optional[float], now: float) -> Path:
    """Move a malformed checkpoint to outbox/rejected/open-run.<saved_at or now>.json."""
    d = Path(tracker_dir) / "outbox" / "rejected"
    d.mkdir(parents=True, exist_ok=True)
    stamp = saved_at if saved_at is not None and 0 <= saved_at < 1e11 else now
    dest = d / f"open-run.{int(stamp)}.json"
    os.replace(path(tracker_dir), dest)
    return dest


class Keeper:
    """Keeps open-run.json in step with the app's open run. Never raises: errors go to
    log_error(where, exc), which rate-limits them. All calls come from the event loop."""

    def __init__(self, tracker_dir, log_error: Callable[[str, BaseException], None]):
        self.dir = Path(tracker_dir)
        self._log_error = log_error
        self.on_disk: Optional[str] = None      # upload id of the run saved in the file
        self.due = False                        # a Paused event asked for a save
        self._saved_at = float("-inf")
        self._unsafe: set = set()               # ended runs not yet in the outbox

    def save(self, run_id: Optional[str], tracker, now: float) -> None:
        if self.on_disk in self._unsafe and self.on_disk != run_id:
            return      # an ended run's checkpoint stays until that run is in the outbox
        self.due = False
        self._saved_at = now
        snap = tracker.snapshot()
        if snap is None or run_id is None:
            return
        try:
            save(self.dir, run_id, snap, tracker.counter_baseline(), now)
            self.on_disk = run_id
        except Exception as e:
            self._log_error("saving the open run to open-run.json", e)

    def step(self, run_id: Optional[str], tracker, now: float) -> None:
        """Once a second: save if a Paused event asked for it, else every 60 s."""
        if not tracker.run_open:
            self.due = False
        elif self.due or now - self._saved_at >= EVERY_S:
            self.save(run_id, tracker, now)

    def ended(self, run_id: str) -> None:
        self._unsafe.add(run_id)

    def finished(self, run_id: str) -> None:
        """Finishing the run is over, whether or not it reached the outbox."""
        self._unsafe.discard(run_id)

    def release(self, run_id: str) -> None:
        """The run is in the outbox, sent or kept in rejected/: its checkpoint can go."""
        if self.on_disk != run_id:
            return
        try:
            delete(self.dir)
            self.on_disk = None
        except Exception as e:
            self._log_error("deleting open-run.json", e)

    def recover(self, now: float, new_id: Callable[[], str]) -> Optional[Saved]:
        """A checkpoint left by an earlier launch, or None; given a new upload id if it has
        none. A malformed one is moved to outbox/rejected/ and logged."""
        try:
            saved = load(self.dir)
            if saved is not None:
                saved.id = saved.id or new_id()
                self.on_disk = saved.id
            return saved
        except Malformed as e:
            try:
                dest = quarantine(self.dir, e.saved_at, now)
                log.warning("open-run.json is malformed (%s), moved to %s", e, dest)
            except Exception as e2:
                self._log_error("moving a malformed open-run.json aside", e2)
        except Exception as e:
            self._log_error("reading open-run.json", e)
        return None
