"""Reader for the game plugin's session files (formats plan section 1)."""
from __future__ import annotations

import json
import logging
import math
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import NamedTuple, Optional

PAUSED = 1
LOADING = 2
MOUNTED = 4
SITTING = 8
DEAD = 16
COMBAT = 32

ON_MAP_WS = frozenset({60, 92445, 93108, 93553, 107119, 229087})

log = logging.getLogger("srhelper")

_NAME = re.compile(r"^\d{8}T\d{6}Z\.jsonl$")
_COMBAT_WINDOW_S = 5.0
_MAX_STEP_S = 2.0
_MAX_T_MS = 1e14
_NOT_ON_FOOT = PAUSED | LOADING | MOUNTED | SITTING | DEAD
_KILL_NAME_MAX = 64     # UTF-16 units, as the site counts a foe's name


@dataclass
class Sample:
    t: float
    ws: int
    x: int
    y: int
    z: int
    f: int


class Kill(NamedTuple):
    t: float
    name: Optional[str]     # the victim's name as the game shows it; None when unnamed


@dataclass
class GameSession:
    samples: list[Sample] = field(default_factory=list)
    kills: list[Kill] = field(default_factory=list)
    hits: list[float] = field(default_factory=list)
    loads: list[float] = field(default_factory=list)
    ended: bool = False
    end_t: float | None = None          # time of the `end` line (clean game exit)


def _num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _kill_name(v) -> Optional[str]:
    """The `n` of a kill line, or None if it's missing, blank, too long for the site, or not
    plain text (a lone surrogate from a JSON escape can't be written to the upload)."""
    if not isinstance(v, str) or not v.strip():
        return None
    try:
        units = len(v.encode("utf-16-le")) // 2
    except UnicodeEncodeError:
        return None
    return v if units <= _KILL_NAME_MAX else None


def _apply(g: GameSession, raw: bytes) -> None:
    """Fold one raw line into the session; anything unusable is skipped."""
    try:
        _apply_line(g, raw)
    except (ValueError, OverflowError, RecursionError, TypeError):
        return


def _apply_line(g: GameSession, raw: bytes) -> None:
    o = json.loads(raw.decode("utf-8", errors="replace"))
    if not isinstance(o, dict) or not _num(o.get("t")) or not 0 < o["t"] < _MAX_T_MS:
        return
    t = o["t"] / 1000
    k = o.get("k")
    if k == "s":
        vals = [o.get(n) for n in ("ws", "x", "y", "z", "f")]
        if all(_num(v) for v in vals):
            g.samples.append(Sample(t, *(int(v) for v in vals)))
    elif k == "kill":
        g.kills.append(Kill(t, _kill_name(o.get("n"))))
    elif k == "hit":
        g.hits.append(t)
    elif k == "load":
        g.loads.append(t)
    elif k == "end":
        g.ended = True
        g.end_t = t


def read_session(path) -> GameSession:
    g = GameSession()
    for raw in Path(path).read_bytes().split(b"\n"):
        if raw.strip():
            _apply(g, raw)
    return g


def _session_files(directory) -> list[Path]:
    try:
        return sorted(p for p in Path(directory).iterdir() if _NAME.match(p.name))
    except OSError:
        return []


def _started_at(p: Path) -> float | None:
    """The UTC launch time in the file name, or None if it isn't a real date."""
    try:
        return datetime.strptime(p.stem, "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc).timestamp()
    except (ValueError, OverflowError, OSError):
        return None


def _cannot_overlap(p: Path, start: float, end: float) -> bool:
    """True if the file launched after the window ended or was last written before it began."""
    launched = _started_at(p)
    if launched is not None and launched > end:
        return True
    try:
        return p.stat().st_mtime < start
    except OSError:
        return False                    # let read_session report it


def read_window(directory, start: float, end: float) -> GameSession:
    """Merge the session files that can overlap the window (a crash and its relaunch give
    two), keeping events with start <= t <= end. Files that can't overlap aren't parsed."""
    out = GameSession()
    for p in _session_files(directory):
        if _cannot_overlap(p, start, end):
            continue
        try:
            g = read_session(p)
        except OSError as e:
            log.warning("skipping unreadable session file %s: %s", p, e)
            continue
        in_win = [x for x in g.samples if start <= x.t <= end]
        out.samples += in_win
        out.kills += [k for k in g.kills if start <= k.t <= end]
        out.hits += [t for t in g.hits if start <= t <= end]
        out.loads += [t for t in g.loads if start <= t <= end]
        if in_win:
            out.ended = g.ended
    return out


class SessionFollower:
    def __init__(self, directory):
        self.dir = Path(directory)
        self._path: Path | None = None
        self._offset = 0
        self._session = GameSession()

    def poll(self) -> GameSession:
        files = _session_files(self.dir)
        if not files:
            return self._session
        newest = files[-1]
        if newest != self._path:
            self._path, self._offset, self._session = newest, 0, GameSession()
        try:
            with open(newest, "rb") as fh:
                fh.seek(0, 2)
                if fh.tell() < self._offset:  # truncated: start over
                    self._offset, self._session = 0, GameSession()
                fh.seek(self._offset)
                data = fh.read()
        except OSError:
            return self._session
        end = data.rfind(b"\n") + 1  # hold back a trailing partial line
        for raw in data[:end].split(b"\n"):
            if raw.strip():
                _apply(self._session, raw)
        self._offset += end
        return self._session

    def in_combat(self, t: float) -> bool:
        last = None
        for s in reversed(self._session.samples):
            if s.t <= t:
                last = s
                break
        return last is not None and t - last.t <= _COMBAT_WINDOW_S and bool(last.f & COMBAT)

    def on_foot_moving_s(self, since: float) -> float:
        total = 0.0
        smp = self._session.samples
        for prev, cur in zip(smp, smp[1:]):
            if cur.t < since or cur.f & _NOT_ON_FOOT:
                continue
            if (cur.x, cur.y) != (prev.x, prev.y):
                total += min(cur.t - prev.t, _MAX_STEP_S)
        return total
