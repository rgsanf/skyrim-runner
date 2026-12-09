"""App loop tests: a virtual clock, a scripted treadmill, and fakes for everything else.

No Bluetooth, network, real mutex or real Documents folder is touched.
"""
import asyncio
import heapq
import json
import logging
import os
import re
from pathlib import Path

import pytest

from srhelper import app as app_mod
from srhelper import uploads as uploads_mod
from srhelper.app import Deps, run_app
from srhelper.config import Config
from srhelper.ftms import TreadmillReading, parse_treadmill_data
from srhelper.gamelog import GameSession
from srhelper.outbox import Outbox
from srhelper.status import (
    CONNECTED, DISCONNECTED, NO_KEY, NOT_CONNECTED, REJECTED, RUN_STARTED,
    SAVED_PENDING, run_saved,
)

FIXTURE = Path(__file__).parent / "fixtures" / "ftms-session1.jsonl"
T0 = 1_000_000.0
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


class VClock:
    """Virtual time: sleepers wake in time order once every task is idle."""

    def __init__(self, t0=T0):
        self.t = t0
        self._heap = []
        self._n = 0

    def now(self):
        return self.t

    async def sleep(self, s):
        fut = asyncio.get_running_loop().create_future()
        self._n += 1
        heapq.heappush(self._heap, (self.t + max(s, 0), self._n, fut))
        await fut

    async def sleep_until(self, when):
        await self.sleep(max(0, when - self.t))

    async def drive(self, task, until):
        """Advance time until the task finishes or `until`; True if it finished."""
        while True:
            for _ in range(30):
                await asyncio.sleep(0)
            if task.done():
                return True
            if not self._heap or self._heap[0][0] > until:
                return False
            when, _, fut = heapq.heappop(self._heap)
            self.t = max(self.t, when)
            if not fut.done():
                fut.set_result(None)


def reading(kmh):
    return lambda t: TreadmillReading(t, kmh, 0.0, None, None, None)


def burst(start, secs, kmh=8.0, step=0.66):
    return [(start + i * step, "reading", reading(kmh)) for i in range(int(secs / step))]


def fixture_events():
    rows = [json.loads(line) for line in FIXTURE.read_text(encoding="utf-8").splitlines() if line.strip()]
    t0 = rows[0]["t"]
    out = []
    for r in rows:
        if "event" in r:
            out.append((r["t"] - t0, r["event"], None))
        else:
            data = bytes.fromhex(r["hex"])
            out.append((r["t"] - t0, "reading", lambda t, d=data: parse_treadmill_data(t, d)))
    return out


class FakeLink:
    def __init__(self, clock, events, find_error=None):
        self.clock, self.events, self.i = clock, events, 0
        self.base = clock.now()
        self.finds = 0
        self.find_error = find_error

    async def find(self, prefix, timeout):
        self.finds += 1
        if self.find_error:
            raise self.find_error
        while self.i < len(self.events) and self.events[self.i][1] != "connected":
            self.i += 1
        if self.i >= len(self.events):
            await self.clock.sleep(timeout)
            return None
        await self.clock.sleep_until(self.base + self.events[self.i][0])
        return "device"

    async def run(self, device, on_reading, on_disconnect, on_connected=None):
        self.i += 1
        if on_connected:
            on_connected()
        while self.i < len(self.events):
            off, kind, payload = self.events[self.i]
            await self.clock.sleep_until(self.base + off)
            self.i += 1
            if kind == "reading":
                on_reading(payload(self.clock.now()))
            elif kind == "disconnected":
                on_disconnect()
                return
            elif kind == "error":
                raise RuntimeError("link blew up")
        await asyncio.Event().wait()  # link stays up, silent


class FakeStatus:
    def __init__(self, clock):
        self.clock, self.log = clock, []

    def say(self, text):
        self.log.append((self.clock.now() - T0, text))

    @property
    def texts(self):
        return [t for _, t in self.log]


class FakeFollower:
    def __init__(self, clock, on_foot=None, poll_error=None, combat=None, end_at=None):
        self.clock, self.on_foot, self.poll_error = clock, on_foot, poll_error
        self.combat = combat                      # function of seconds since start, or None
        self.end_at = end_at                      # the game's `end` line, s since start, or None

    def poll(self):
        if self.poll_error:
            raise self.poll_error
        if self.end_at is not None and self.clock.now() - T0 >= self.end_at:
            return GameSession(ended=True, end_t=T0 + self.end_at)
        return GameSession()

    def in_combat(self, t):
        return bool(self.combat and self.combat(t - T0))

    def on_foot_moving_s(self, since):
        return self.on_foot(since) if self.on_foot else 0.0


class Scenario:
    def __init__(self, tmp_path, events=(), *, key="secret-key", send_result="ok",
                 game=True, pause_end_s=300, on_foot=None, poll_error=None, find_error=None,
                 combat=None, game_end_at=None):
        self.clock = VClock()
        self.dir = tmp_path
        self.link = FakeLink(self.clock, list(events), find_error)
        self.status = FakeStatus(self.clock)
        self.outbox = Outbox(tmp_path)
        self.key = key
        self.send_result = send_result
        self.send_calls = []
        self.game = game  # bool, or a function of seconds since start
        self.game_checks = 0

        async def inline(fn, *a):
            return fn(*a)

        def send(url, k, id, payload):
            self.send_calls.append((self.clock.now() - T0, url, k, id, payload))
            r = self.send_result
            if isinstance(r, dict):
                r = r[id]
            elif isinstance(r, list):
                r = r.pop(0) if len(r) > 1 else r[0]
            if isinstance(r, Exception):
                raise r
            return r

        def game_running():
            self.game_checks += 1
            g = self.game
            return g(self.clock.now() - T0) if callable(g) else g

        self.deps = Deps(
            tracker_dir=tmp_path, now=self.clock.now, sleep=self.clock.sleep,
            link=self.link,
            follower=FakeFollower(self.clock, on_foot, poll_error, combat, game_end_at),
            outbox=self.outbox, send=send, status=self.status,
            game_running=game_running,
            load_config=lambda: Config("https://site.test", self.key, "HZ_"),
            pause_end_s=pause_end_s, run_blocking=inline,
        )

    def run(self, until):
        """Returns the exit time (s since start) or None if still running at `until`."""
        async def go():
            task = asyncio.create_task(run_app(self.deps))
            finished = await self.clock.drive(task, T0 + until)
            if not finished:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
                return None
            assert task.result() == 0
            return self.clock.now() - T0
        return asyncio.run(go())


def sessions_dir(tmp_path):
    return tmp_path / "sessions"


# ---------------------------------------------------------------- the brief's five

def test_full_recording_is_uploaded_as_two_runs_split_by_the_power_off(tmp_path):
    # The console was switched off at 553 s, 156 s after the belt stopped, and stayed off
    # 105 s: the first run ends 60 s after the power-off (C1 b), not with the 5-minute rule.
    s = Scenario(tmp_path, fixture_events(), game=lambda t: t < 1100)
    exit_t = s.run(until=1400)
    assert len(s.send_calls) == 2
    (t1, url, key, id1, first), (t2, _, _, id2, second) = s.send_calls
    assert url == "https://site.test" and key == "secret-key"
    assert UUID_RE.match(id1) and UUID_RE.match(id2) and id1 != id2
    assert 613 <= t1 <= 615 and 806 <= t2 <= 808
    assert (first["distanceMi"], first["durationSec"]) == (0.46, 360)   # README: 740 m / 360 s
    assert (second["distanceMi"], second["durationSec"]) == (0.04, 59)  # 60 m / 59 s
    assert first["v"] == second["v"] == 1
    assert s.outbox.pending() == []
    texts = s.status.texts
    assert texts.count(RUN_STARTED) == 2
    assert texts.count(CONNECTED) == 2          # console powered on twice in the recording
    assert texts[-1] == run_saved(second["distanceMi"])
    assert texts.count(DISCONNECTED) == 0       # both drops happened while the belt was stopped
    assert exit_t is not None and exit_t >= 1100 + 60


def test_not_connected_warning_after_two_minutes_on_foot(tmp_path):
    # no treadmill ever; Ryan walks continuously from launch
    s = Scenario(tmp_path, [], on_foot=lambda since: s.clock.now() - since)
    s.run(until=800)
    warns = [t for t, text in s.status.log if text == NOT_CONNECTED]
    assert warns, "no warning"
    assert 120 <= warns[0] <= 125
    assert len(warns) == 2                       # once per 10 minutes at most: 120 s, then >= 720 s
    assert warns[1] - warns[0] >= 600


def s_now(s):
    return s.clock.now() - T0


def test_no_warning_before_two_minutes(tmp_path):
    s = Scenario(tmp_path, [], on_foot=lambda since: 119.0)
    s.run(until=300)
    assert NOT_CONNECTED not in s.status.texts


def test_exits_after_the_game_closes_and_the_outbox_is_empty(tmp_path):
    s = Scenario(tmp_path, [], game=False)
    exit_t = s.run(until=300)
    assert exit_t is not None
    assert 60 <= exit_t <= 65


def test_does_not_exit_while_a_run_is_open(tmp_path):
    events = [(0, "connected", None)] + burst(0.5, 30)
    s = Scenario(tmp_path, events, game=False)
    assert s.run(until=250) is None              # belt silent but the run is still open
    assert s.send_calls == []

    s2 = Scenario(tmp_path / "again", events, game=False)
    exit_t = s2.run(until=700)
    assert len(s2.send_calls) == 1
    assert exit_t is not None and exit_t >= 330 + 60  # 30 s run + 300 s rule, then the 60 s countdown


def test_second_instance_exits_immediately(tmp_path, monkeypatch):
    called = []

    async def boom(deps):
        called.append(deps)
        return 0

    monkeypatch.setattr(app_mod, "run_app", boom)
    code = app_mod.main(["--dir", str(tmp_path / "t")], acquire_mutex=lambda: None)
    assert code == 0
    assert called == []
    assert not (tmp_path / "t").exists()         # touched nothing


def test_main_builds_deps_from_flags(tmp_path, monkeypatch):
    got = []

    async def fake_run_app(deps):
        got.append(deps)
        return 0

    monkeypatch.setattr(app_mod, "run_app", fake_run_app)
    handle = object()
    code = app_mod.main(["--dir", str(tmp_path / "t"), "--test-pause-end", "5"],
                        acquire_mutex=lambda: handle)
    assert code == 0
    deps = got[0]
    assert deps.pause_end_s == 5
    assert Path(deps.tracker_dir) == tmp_path / "t"
    assert (tmp_path / "t" / "helper.log").exists()
    for name in ("srhelper", None):                                         # released the log file
        assert not [h for h in logging.getLogger(name).handlers
                    if getattr(h, "baseFilename", "").startswith(str(tmp_path))]


# ---------------------------------------------------------------- rulings 13

def drop_events(drop_at, *, extra=()):
    return [(0, "connected", None)] + burst(0.5, 20) + [(drop_at, "disconnected", None)] + list(extra)


def test_drop_while_moving_and_not_back_in_10s_says_disconnected(tmp_path):
    s = Scenario(tmp_path, drop_events(20.5))
    s.run(until=60)
    hits = [t for t, text in s.status.log if text == DISCONNECTED]
    assert len(hits) == 1
    assert 30.5 <= hits[0] <= 33


def test_drop_while_paused_is_silent(tmp_path):
    s = Scenario(tmp_path, drop_events(30))      # last reading ~20 s, belt stopped 10 s before the drop
    s.run(until=100)
    assert DISCONNECTED not in s.status.texts


def test_drop_while_moving_but_back_within_10s_is_silent(tmp_path):
    back = [(25, "connected", None)] + burst(25.5, 15)
    s = Scenario(tmp_path, drop_events(20.5, extra=back))
    s.run(until=60)
    assert DISCONNECTED not in s.status.texts
    assert s.status.texts.count(CONNECTED) == 2


def two_runs():
    return ([(0, "connected", None)] + burst(0.5, 30)
            + burst(200, 30))                    # pause_end_s=60 below: the first run is over by then


def test_no_key_says_so_once_then_keeps_runs(tmp_path):
    s = Scenario(tmp_path, two_runs(), key="", pause_end_s=60)
    s.run(until=400)
    texts = s.status.texts
    assert texts.count(NO_KEY) == 1
    assert texts.count(SAVED_PENDING) == 1
    assert texts.index(NO_KEY) < texts.index(SAVED_PENDING)
    assert s.send_calls == []
    assert len(s.outbox.pending()) == 2


def test_key_set_while_running_is_picked_up_by_the_five_minute_retry(tmp_path):
    s = Scenario(tmp_path, [], key="")
    Outbox(tmp_path).add("a" * 8 + "-0000-4000-8000-" + "0" * 12, {"v": 1, "distanceMi": 1.0})
    original = s.deps.load_config
    calls = {"n": 0}

    def cfg():
        calls["n"] += 1
        if s_now(s) > 100:
            s.key = "late-key"
        return original()

    s.deps.load_config = cfg
    s.run(until=500)
    assert len(s.send_calls) == 1
    assert 300 <= s.send_calls[0][0] <= 305       # startup retry skipped silently, then +5 min
    assert s.outbox.pending() == []
    assert s.status.texts == []


def test_zero_mile_run_is_discarded(tmp_path):
    events = [(0, "connected", None), (1, "reading", reading(8.0))]
    s = Scenario(tmp_path, events, pause_end_s=30)
    s.run(until=200)
    assert s.send_calls == []
    assert s.outbox.pending() == []
    assert s.status.texts == [CONNECTED, RUN_STARTED]


def test_rejected_run_is_moved_aside_and_announced(tmp_path):
    events = [(0, "connected", None)] + burst(0.5, 30)
    s = Scenario(tmp_path, events, send_result="rejected", pause_end_s=60)
    s.run(until=200)
    assert s.status.texts[-1] == REJECTED
    assert s.outbox.pending() == []
    assert len(list((tmp_path / "outbox" / "rejected").glob("*.json"))) == 1


def test_failed_upload_says_saved_pending_and_retries_every_five_minutes(tmp_path):
    events = [(0, "connected", None)] + burst(0.5, 30)
    s = Scenario(tmp_path, events, send_result="retry", pause_end_s=60)
    s.run(until=1000)
    assert s.status.texts[-1] == SAVED_PENDING
    assert s.status.texts.count(SAVED_PENDING) == 1   # the retries are silent
    assert len(s.outbox.pending()) == 1
    times = [round(c[0]) for c in s.send_calls]
    assert times[0] < 100 and len(times) >= 3
    assert all(298 <= b - a <= 306 for a, b in zip(times[1:], times[2:]))


def test_exit_countdown_resets_when_the_game_comes_back(tmp_path):
    # closed 0-40 s, running 40-100 s, closed again from 100 s
    s = Scenario(tmp_path, [], game=lambda t: 40 <= t < 100)
    exit_t = s.run(until=400)
    assert exit_t is not None
    assert exit_t >= 100 + 60                     # counted from the second close, not the first


def test_exits_with_pending_runs_once_a_retry_has_failed(tmp_path):
    Outbox(tmp_path).add("b" * 8 + "-0000-4000-8000-" + "0" * 12, {"v": 1, "distanceMi": 1.0})
    s = Scenario(tmp_path, [], game=False, send_result="retry")
    exit_t = s.run(until=300)
    assert exit_t is not None and 60 <= exit_t <= 65
    assert len(s.outbox.pending()) == 1           # kept for the next launch


def test_never_exits_while_the_game_is_running(tmp_path):
    Outbox(tmp_path).add("c" * 8 + "-0000-4000-8000-" + "0" * 12, {"v": 1, "distanceMi": 1.0})
    s = Scenario(tmp_path, [], game=True, send_result="retry")
    assert s.run(until=300) is None               # game is running: never exit


# ---------------------------------------------------------------- robustness

def test_loops_survive_exceptions_and_repeats_are_logged_once(tmp_path, caplog):
    events = [(0, "connected", None)] + burst(0.5, 30)
    s = Scenario(tmp_path, events, pause_end_s=60, poll_error=RuntimeError("disk gone"))
    with caplog.at_level(logging.WARNING, logger="srhelper"):
        s.run(until=300)
    assert len(s.send_calls) == 1                 # the run still finished and uploaded
    errs = [r for r in caplog.records if "disk gone" in r.getMessage()]
    assert len(errs) == 1                         # 300 identical failures, one log line
    assert errs[0].exc_info is not None


def test_bluetooth_errors_are_retried_and_logged_once(tmp_path, caplog):
    s = Scenario(tmp_path, [], find_error=OSError("adapter is off"))
    with caplog.at_level(logging.WARNING, logger="srhelper"):
        s.run(until=300)
    assert s.link.finds >= 25                     # every 10 s
    errs = [r for r in caplog.records if "adapter is off" in r.getMessage()]
    assert len(errs) == 1
    s2 = Scenario(tmp_path / "b", [], find_error=OSError("adapter is off"))
    with caplog.at_level(logging.WARNING, logger="srhelper"):
        s2.run(until=1300)
    assert len([r for r in caplog.records if "adapter is off" in r.getMessage()]) >= 2


def test_the_upload_key_is_never_logged(tmp_path, caplog):
    events = [(0, "connected", None)] + burst(0.5, 30)
    s = Scenario(tmp_path, events, pause_end_s=60, send_result="rejected", key="TOP-SECRET-KEY")
    with caplog.at_level(logging.DEBUG, logger="srhelper"):
        s.run(until=200)
    assert "TOP-SECRET-KEY" not in caplog.text
    assert "TOP-SECRET-KEY" not in (tmp_path / "outbox" / "rejected").glob("*.reason.txt").__next__().read_text()


# ---------------------------------------------------------------- fix round 1

def one_run():
    return [(0, "connected", None)] + burst(0.5, 30)


def test_a_run_is_still_uploaded_when_the_game_log_cannot_be_read(tmp_path, monkeypatch):
    def boom(*a, **k):
        raise OSError("sessions folder locked")

    monkeypatch.setattr(uploads_mod, "read_window", boom)
    s = Scenario(tmp_path, one_run(), pause_end_s=60)
    s.run(until=200)
    assert len(s.send_calls) == 1
    payload = s.send_calls[0][4]
    assert payload["track"] == [] and payload["fights"] == []
    assert s.status.texts[-1] == run_saved(payload["distanceMi"])


def test_a_run_whose_upload_cannot_be_built_is_saved_for_manual_recovery(tmp_path, monkeypatch):
    def boom(*a, **k):
        raise ValueError("bad sample")

    monkeypatch.setattr(uploads_mod, "build_upload", boom)
    s = Scenario(tmp_path, one_run(), pause_end_s=60)
    s.run(until=200)
    files = list((tmp_path / "outbox" / "rejected").glob("*.finished-run.json"))
    assert len(files) == 1
    saved = json.loads(files[0].read_text(encoding="utf-8"))
    assert saved["distance_mi"] > 0 and "samples" in saved
    assert s.status.texts[-1] == REJECTED
    assert s.send_calls == []


def flaky_add(outbox, times):
    real = outbox.add
    left = {"n": times}

    def add(id, payload):
        if left["n"] > 0:
            left["n"] -= 1
            raise OSError("disk full")
        real(id, payload)

    outbox.add = add


def test_outbox_add_failure_still_sends_the_run(tmp_path):
    s = Scenario(tmp_path, one_run(), pause_end_s=60)
    flaky_add(s.outbox, 1)
    s.run(until=200)
    assert len(s.send_calls) == 1
    assert s.status.texts[-1].startswith("Skyrim Runner: run saved, ")
    assert s.outbox.pending() == []


def test_outbox_add_failure_keeps_the_run_in_memory_and_retries_it(tmp_path):
    s = Scenario(tmp_path, one_run(), pause_end_s=60, send_result=["retry", "ok"])
    flaky_add(s.outbox, 1)
    s.run(until=400)                               # first try at ~90 s, retry pass at ~390 s
    assert len(s.send_calls) == 2
    assert s.send_calls[0][3] == s.send_calls[1][3]
    assert s.outbox.pending() == []                # re-added, then sent


def test_a_raising_item_does_not_stop_the_retry_pass_or_block_exit(tmp_path):
    a = "a" * 8 + "-0000-4000-8000-" + "0" * 12
    b = "b" * 8 + "-0000-4000-8000-" + "0" * 12
    for i in (a, b):
        Outbox(tmp_path).add(i, {"v": 1, "distanceMi": 1.0})
    s = Scenario(tmp_path, [], game=False, send_result={a: RuntimeError("boom"), b: "ok"})
    exit_t = s.run(until=300)
    assert b in [c[3] for c in s.send_calls]
    assert [i for i, _ in s.outbox.pending()] == [a]
    assert exit_t is not None and 60 <= exit_t <= 65


def test_the_treadmill_loop_survives_a_failing_disconnect_handler(tmp_path, monkeypatch):
    class Flaky(app_mod.BeltTracker):
        failed = False

        def disconnected(self, t):
            if not Flaky.failed:
                Flaky.failed = True
                raise RuntimeError("tracker bug")
            return super().disconnected(t)

    monkeypatch.setattr(app_mod, "BeltTracker", Flaky)
    events = ([(0, "connected", None)] + burst(0.5, 10) + [(11, "error", None),
              (30, "connected", None)] + burst(30.5, 10))
    s = Scenario(tmp_path, events, pause_end_s=60)
    s.run(until=200)
    assert s.status.texts.count(CONNECTED) == 2    # it reconnected after the failure
    assert len(s.send_calls) == 1


# ---------------------------------------------------------------- final review: I4 (401)

def test_401_keeps_the_run_in_the_outbox_and_says_rejected_once(tmp_path, caplog):
    s = Scenario(tmp_path, one_run(), pause_end_s=60, send_result="unauthorized")
    with caplog.at_level(logging.INFO, logger="srhelper"):
        s.run(until=1000)
    assert s.status.texts.count(REJECTED) == 1
    assert s.status.texts[-1] == REJECTED
    assert len(s.outbox.pending()) == 1
    assert not (tmp_path / "outbox" / "rejected").exists()
    assert "upload key refused (HTTP 401); runs stay in the outbox until the key in config.ini changes" \
        in caplog.text
    assert "secret-key" not in caplog.text


def test_401_same_key_skips_later_sends(tmp_path):
    s = Scenario(tmp_path, one_run(), pause_end_s=60, send_result="unauthorized")
    s.run(until=1000)                              # run end at ~90 s, retry passes at 300, 600, 900
    assert len(s.send_calls) == 1


def test_401_then_a_changed_key_sends_the_kept_run(tmp_path):
    s = Scenario(tmp_path, one_run(), pause_end_s=60, send_result=["unauthorized", "ok"])
    original = s.deps.load_config

    def cfg():
        if s_now(s) > 200:
            s.key = "new-key"
        return original()

    s.deps.load_config = cfg
    s.run(until=1000)
    assert [c[2] for c in s.send_calls] == ["secret-key", "new-key"]
    assert s.outbox.pending() == []
    assert s.status.texts.count(REJECTED) == 1


def test_a_skipped_send_for_a_refused_key_counts_as_a_failed_retry(tmp_path):
    Outbox(tmp_path).add("d" * 8 + "-0000-4000-8000-" + "0" * 12, {"v": 1, "distanceMi": 1.0})
    s = Scenario(tmp_path, [], game=lambda t: t < 100, send_result="unauthorized")
    exit_t = s.run(until=600)
    assert len(s.send_calls) == 1                  # the startup pass; later passes are skipped
    assert exit_t is not None and 120 + 60 <= exit_t <= 120 + 65
    assert len(s.outbox.pending()) == 1


# ---------------------------------------------------------------- final review: M2, M10

def test_a_retry_result_does_not_stop_the_pass(tmp_path):
    a = "a" * 8 + "-0000-4000-8000-" + "0" * 12
    b = "b" * 8 + "-0000-4000-8000-" + "0" * 12
    ob = Outbox(tmp_path)
    ob.add(a, {"v": 1, "distanceMi": 1.0})
    ob.add(b, {"v": 1, "distanceMi": 2.0})
    os.utime(tmp_path / "outbox" / f"{a}.json", (1000, 1000))   # a is older: tried first
    s = Scenario(tmp_path, [], send_result={a: "retry", b: "ok"})
    s.run(until=100)                                            # just the startup pass
    assert [c[3] for c in s.send_calls] == [a, b]
    assert [i for i, _ in s.outbox.pending()] == [a]


def test_a_failed_upload_at_run_end_lets_the_helper_exit_soon_after_the_game_closed(tmp_path):
    s = Scenario(tmp_path, one_run(), game=False, send_result="retry", pause_end_s=60)
    exit_t = s.run(until=1000)
    assert len(s.send_calls) == 1                               # at run end, ~90 s
    assert exit_t is not None and 90 + 60 <= exit_t <= 90 + 65  # not after the next 5-min pass
    assert len(s.outbox.pending()) == 1


# ---------------------------------------------------------------- final review: I1

def drifting(s, drift, tasklist_s=0.2):
    """Real-world timing: each sleep overshoots by `drift`, and tasklist takes a moment."""
    real_sleep = s.clock.sleep

    async def sleep(x):
        await real_sleep(x + drift)

    async def blocking(fn, *a):
        if fn is s.deps.game_running:
            await real_sleep(tasklist_s)
        return fn(*a)

    s.deps.sleep = sleep
    s.deps.run_blocking = blocking


@pytest.mark.parametrize("relaunch", [31, 40, 50, 59])
def test_no_exit_when_the_game_relaunched_after_the_last_periodic_check(tmp_path, relaunch):
    # Closed at 0, relaunched at `relaunch`. With drift the periodic checks land at ~0.2 and
    # ~30.9, and the 60 s countdown ends at ~60.3 before the third check: exiting then would
    # leave the relaunched game's plugin finding the dying helper's mutex.
    s = Scenario(tmp_path, [], game=lambda t: t >= relaunch)
    drifting(s, 0.05)
    assert s.run(until=400) is None


def test_exit_is_logged_with_the_outbox_state(tmp_path, caplog):
    s = Scenario(tmp_path, [], game=False)
    with caplog.at_level(logging.INFO, logger="srhelper"):
        assert s.run(until=300) is not None
    assert "exiting: game closed, no open run, outbox empty" in caplog.text

    Outbox(tmp_path / "b").add("e" * 8 + "-0000-4000-8000-" + "0" * 12, {"v": 1, "distanceMi": 1.0})
    s2 = Scenario(tmp_path / "b", [], game=False, send_result="retry")
    caplog.clear()
    with caplog.at_level(logging.INFO, logger="srhelper"):
        assert s2.run(until=300) is not None
    assert "exiting: game closed, no open run, outbox retry failed" in caplog.text


# ---------------------------------------------------------------- final review: I2, M6

def _fake_run_app(monkeypatch, code=0):
    got = []

    async def fake(deps):
        got.append(deps)
        logging.getLogger("srhelper").info("fake app ran")
        return code

    monkeypatch.setattr(app_mod, "run_app", fake)
    return got


def test_main_runs_when_the_tracker_log_cannot_be_opened(tmp_path, monkeypatch):
    got = _fake_run_app(monkeypatch)
    real = app_mod.paths.setup_logging
    tracker = tmp_path / "t"

    def picky(d):
        if Path(d) == tracker:
            raise PermissionError("Controlled Folder Access")
        return real(d)

    monkeypatch.setattr(app_mod.paths, "setup_logging", picky)
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "local"))
    assert app_mod.main(["--dir", str(tracker)], acquire_mutex=lambda: object()) == 0
    assert len(got) == 1
    text = (tmp_path / "local" / "SkyrimRunner" / "helper.log").read_text(encoding="utf-8")
    assert "PermissionError" in text and "fake app ran" in text


def test_main_runs_with_no_log_file_at_all(tmp_path, monkeypatch):
    got = _fake_run_app(monkeypatch)

    def boom(d):
        raise PermissionError("nowhere to write")

    monkeypatch.setattr(app_mod.paths, "setup_logging", boom)
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "local"))
    assert app_mod.main(["--dir", str(tmp_path / "t")], acquire_mutex=lambda: object()) == 0
    assert len(got) == 1


def test_a_failing_mutex_is_logged_and_gives_a_clean_exit_code(tmp_path, monkeypatch, caplog):
    got = _fake_run_app(monkeypatch)

    def boom():
        raise OSError("CreateMutexW failed: 5")

    with caplog.at_level(logging.INFO, logger="srhelper"):
        code = app_mod.main(["--dir", str(tmp_path / "t")], acquire_mutex=boom)
    assert code == 1
    assert got == []
    assert "CreateMutexW failed" in caplog.text


def _run_entry_point(monkeypatch, main):
    import runpy

    import srhelper.app
    exits = []

    def fake_exit(code):
        exits.append(code)
        raise SystemExit(f"os._exit({code})")

    monkeypatch.setattr(srhelper.app, "main", main)
    monkeypatch.setattr(os, "_exit", fake_exit)
    with pytest.raises(SystemExit) as e:
        runpy.run_module("srhelper", run_name="__main__")
    return exits, e.value.code


def test_entry_point_never_lets_an_exception_reach_the_bootloader(monkeypatch):
    def crash():
        raise RuntimeError("bug")

    exits, _ = _run_entry_point(monkeypatch, crash)
    assert exits == [1]

    def interrupted():
        raise KeyboardInterrupt

    exits, _ = _run_entry_point(monkeypatch, interrupted)
    assert exits == [1]


def test_entry_point_passes_exit_codes_and_system_exit_through(monkeypatch):
    exits, code = _run_entry_point(monkeypatch, lambda: 0)
    assert exits == [] and code == 0

    def usage_error():
        raise SystemExit(2)

    exits, code = _run_entry_point(monkeypatch, usage_error)
    assert exits == [] and code == 2


class SchedulingFollower(FakeFollower):
    """Makes asyncio report an error of its own: a loop callback that raises."""

    def poll(self):
        if not getattr(self, "_done", False):
            self._done = True
            asyncio.get_running_loop().call_soon(lambda: 1 / 0)
        return GameSession()


def test_asyncio_error_reports_go_to_the_helper_log(tmp_path, caplog):
    s = Scenario(tmp_path, [])
    s.deps.follower = SchedulingFollower(s.clock)
    with caplog.at_level(logging.WARNING):
        s.run(until=10)
    mine = [r for r in caplog.records if r.name == "srhelper" and r.exc_info
            and isinstance(r.exc_info[1], ZeroDivisionError)]
    assert len(mine) == 1
    assert not [r for r in caplog.records if r.name == "asyncio"]


# ---------------------------------------------------------------- final review: M7

def test_the_game_log_is_read_off_the_event_loop(tmp_path):
    s = Scenario(tmp_path, one_run(), pause_end_s=60)
    offloaded = []
    inline = s.deps.run_blocking

    async def spy(fn, *a):
        offloaded.append(getattr(fn, "__name__", fn))
        return await inline(fn, *a)

    s.deps.run_blocking = spy
    s.run(until=200)
    assert len(s.send_calls) == 1
    assert "read_window" in offloaded


# ---------------------------------------------------------------- final review: I5

def probe_run():
    """final_fight_probe.py's shape: 10 min at 6.4 km/h, one reading a second, whole seconds."""
    return [(0, "connected", None)] + [
        (i, "reading", lambda t, i=i: TreadmillReading(t, 6.4, 0.0, i * 2, i, None))
        for i in range(600)]


def write_session(tmp_path, fight_from, fight_to, kills):
    d = tmp_path / "sessions"
    d.mkdir()
    lines = []
    for i in range(900):                          # a sample a second for 15 min, from T0
        f = 32 if fight_from <= i <= fight_to else 0
        lines.append(json.dumps({"k": "s", "t": int((T0 + i) * 1000), "ws": 60,
                                 "x": 1000 + min(i, 600) * 3, "y": 0, "z": 0, "f": f}))
    lines += [json.dumps({"k": "kill", "t": int((T0 + k) * 1000)}) for k in kills]
    (d / "19700112T134640Z.jsonl").write_text("\n".join(lines) + "\n", encoding="utf-8")  # T0, UTC


def test_the_fight_that_kept_the_run_open_is_uploaded(tmp_path):
    # Belt stops at 599 s; enemies 3 s later; a 2-minute fight (603-723 s) with 3 kills.
    write_session(tmp_path, 603, 723, kills=(610, 630, 655))
    s = Scenario(tmp_path, probe_run(), combat=lambda t: 603 <= t <= 723)
    s.run(until=1100)                             # the run ends 300 s after the fight
    assert len(s.send_calls) == 1
    up = s.send_calls[0][4]
    span = 599                                    # endedAt - startedAt
    assert up["track"][-1][-1][0] <= span         # the track still stops at the last step
    assert len(up["fights"]) == 1
    f = up["fights"][0]
    assert f["startSec"] == 603 and f["startSec"] <= span + 60
    assert f["endSec"] == span + 60               # clamped: the site allows the run + 60 s
    assert f["kills"] == 3


def test_a_fight_starting_90s_after_the_last_step_is_still_dropped(tmp_path):
    write_session(tmp_path, 689, 809, kills=(700,))
    s = Scenario(tmp_path, probe_run(), combat=lambda t: 689 <= t <= 809)
    s.run(until=1200)
    assert len(s.send_calls) == 1
    assert s.send_calls[0][4]["fights"] == []


# ---------------------------------------------------------------- final review: C1

LAST_STEP = 0.5 + 44 * 0.66                        # one_run()'s last moving reading, ~29.54 s


def test_a_clean_game_exit_with_the_belt_stopped_uploads_the_run_within_seconds(tmp_path):
    s = Scenario(tmp_path, one_run(), game_end_at=45, game=lambda t: t < 46)
    s.run(until=400)
    assert len(s.send_calls) == 1
    assert 45 <= s.send_calls[0][0] <= 48            # not 300 s after the last step
    assert s.send_calls[0][4]["endedAt"] == "1970-01-12T13:47:10Z"   # the last step, as usual


def test_a_clean_game_exit_while_the_belt_moves_ends_the_run_once_it_stops(tmp_path):
    s = Scenario(tmp_path, one_run(), game_end_at=20)
    s.run(until=400)
    assert len(s.send_calls) == 1
    assert LAST_STEP + 3 <= s.send_calls[0][0] <= LAST_STEP + 6


def test_an_end_line_from_before_the_run_does_not_end_it(tmp_path):
    # e.g. the plugin can't write this launch's session file: the newest one is an old
    # session that ended cleanly. Pauses must still be pauses.
    s = Scenario(tmp_path, one_run(), game_end_at=-100)
    s.run(until=400)
    assert len(s.send_calls) == 1
    assert 300 + LAST_STEP <= s.send_calls[0][0] <= 300 + LAST_STEP + 2


def test_a_crash_keeps_the_five_minute_window(tmp_path):
    s = Scenario(tmp_path, one_run(), game=lambda t: t < 40)      # no `end` line
    s.run(until=400)
    assert len(s.send_calls) == 1
    assert 300 + LAST_STEP <= s.send_calls[0][0] <= 300 + LAST_STEP + 2


def test_console_off_after_the_belt_stopped_ends_the_run_60s_later(tmp_path):
    s = Scenario(tmp_path, one_run() + [(40, "disconnected", None)])
    s.run(until=400)
    assert len(s.send_calls) == 1
    assert 100 <= s.send_calls[0][0] <= 102
    assert DISCONNECTED not in s.status.texts


def test_console_back_within_60s_does_not_end_the_run_early(tmp_path):
    s = Scenario(tmp_path, one_run() + [(40, "disconnected", None), (70, "connected", None)])
    s.run(until=400)
    assert len(s.send_calls) == 1
    assert 300 + LAST_STEP <= s.send_calls[0][0] <= 300 + LAST_STEP + 2


def test_a_drop_while_moving_keeps_the_five_minute_rule(tmp_path):
    s = Scenario(tmp_path, one_run() + [(LAST_STEP + 0.4, "disconnected", None)])
    s.run(until=400)
    assert DISCONNECTED in s.status.texts
    assert len(s.send_calls) == 1
    assert 300 + LAST_STEP <= s.send_calls[0][0] <= 300 + LAST_STEP + 2


def test_combat_after_the_console_went_off_falls_back_to_the_five_minute_rule(tmp_path):
    s = Scenario(tmp_path, one_run() + [(40, "disconnected", None)], combat=lambda t: 50 <= t <= 55)
    s.run(until=500)
    assert len(s.send_calls) == 1
    assert 355 <= s.send_calls[0][0] <= 357           # 5 minutes from the end of the fight


class Peek(FakeFollower):
    # Reads open-run.json once, at `at` seconds, from inside the running app.
    def __init__(self, clock, path, at):
        super().__init__(clock)
        self.path, self.at, self.seen = path, at, None

    def poll(self):
        if self.seen is None and self.clock.now() - T0 >= self.at:
            self.seen = json.loads(self.path.read_text(encoding="utf-8"))
        return super().poll()


def test_the_checkpoint_is_written_on_paused_and_gone_after_the_upload(tmp_path):
    s = Scenario(tmp_path, one_run(), pause_end_s=300)
    peek = s.deps.follower = Peek(s.clock, tmp_path / "open-run.json", at=40)
    s.run(until=400)
    data = peek.seen
    assert data["v"] == 1
    assert 32 <= data["saved_at"] - T0 <= 35         # the Paused at ~33 s, not the 60 s save
    assert data["run"]["ended_at"] == pytest.approx(T0 + LAST_STEP)
    assert set(data["counters"]) == {"distance_m", "elapsed_s", "kcal"}
    assert len(s.send_calls) == 1
    assert s.send_calls[0][3] == data["id"]          # the checkpoint carries the upload id
    assert not (tmp_path / "open-run.json").exists()


def leftover(tmp_path, *, saved_at, counters=None, run_id="0f0f0f0f-0000-4000-8000-000000000000",
             distance=1.25):
    run = {"started_at": T0 - 3600.0, "ended_at": T0 - 3000.0, "duration_s": 600.0,
           "distance_mi": distance, "incline_avg": 1.0, "climb_ft": 10.0, "calories": 100,
           "avg_hr": None, "samples": [[T0 - 3600.0 + i, 5.0, 1.0] for i in range(601)],
           "combat_extended": False}
    data = {"v": 1, "saved_at": saved_at, "id": run_id, "run": run,
            "counters": counters or {"distance_m": 2010, "elapsed_s": 600, "kcal": 100}}
    (tmp_path / "open-run.json").write_text(json.dumps(data), encoding="utf-8")
    return run_id


def test_a_leftover_checkpoint_is_uploaded_once_and_deleted(tmp_path):
    run_id = leftover(tmp_path, saved_at=T0 - 2990)
    s = Scenario(tmp_path, [], game=False)
    exit_t = s.run(until=300)
    assert [c[3] for c in s.send_calls] == [run_id]
    payload = s.send_calls[0][4]
    assert payload["distanceMi"] == 1.25 and payload["durationSec"] == 600
    assert s.send_calls[0][0] < 2                    # at startup
    assert not (tmp_path / "open-run.json").exists()
    assert s.outbox.pending() == []
    assert exit_t is not None and 60 <= exit_t <= 65


def test_a_leftover_checkpoint_with_no_distance_is_just_deleted(tmp_path):
    leftover(tmp_path, saved_at=T0 - 2990, distance=0.004)
    s = Scenario(tmp_path, [], game=False)
    s.run(until=300)
    assert s.send_calls == []
    assert not (tmp_path / "open-run.json").exists()


def test_a_malformed_checkpoint_is_moved_aside_and_logged(tmp_path, caplog):
    (tmp_path / "open-run.json").write_text('{"v": 1, "saved_at": 999, "run": "?"}', encoding="utf-8")
    s = Scenario(tmp_path, [], game=False)
    with caplog.at_level(logging.WARNING, logger="srhelper"):
        s.run(until=300)
    assert s.send_calls == []
    assert (tmp_path / "outbox" / "rejected" / "open-run.999.json").exists()
    assert not (tmp_path / "open-run.json").exists()
    assert "open-run.json is malformed" in caplog.text


def counting_run():
    # The console workout carries on from 2010 m / 600 s / 100 kcal, the checkpoint's counters.
    return [(0, "connected", None)] + [
        (i, "reading", lambda t, i=i: TreadmillReading(t, 8.0, 0.0, 2010 + 10 * (i // 5),
                                                       600 + i, 100 + i // 10))
        for i in range(1, 61)]


@pytest.mark.parametrize("age_h, miles, seconds", [(0.5, 0.07, 60), (7, 1.32, 660)])
def test_a_fresh_checkpoint_seeds_the_counters_so_nothing_is_counted_twice(tmp_path, age_h,
                                                                            miles, seconds):
    leftover(tmp_path, saved_at=T0 - age_h * 3600)
    s = Scenario(tmp_path, counting_run(), pause_end_s=60)
    s.run(until=300)
    assert len(s.send_calls) == 2                    # the leftover run, then the new one
    new = s.send_calls[1][4]
    assert (new["distanceMi"], new["durationSec"]) == (miles, seconds)


def test_a_failing_checkpoint_recovery_does_not_stop_the_helper(tmp_path, monkeypatch, caplog):
    leftover(tmp_path, saved_at=T0 - 60)            # fresh: recovery builds a seeded tracker
    real = app_mod.BeltTracker
    calls = {"n": 0}

    def second_call_raises(*a, **k):                # App() builds the first, recovery the second
        calls["n"] += 1
        if calls["n"] == 2:
            raise RuntimeError("tracker bug")
        return real(*a, **k)

    monkeypatch.setattr(app_mod, "BeltTracker", second_call_raises)
    s = Scenario(tmp_path, one_run(), pause_end_s=60)
    with caplog.at_level(logging.ERROR, logger="srhelper"):
        s.run(until=200)
    assert "tracker bug" in caplog.text
    assert len(s.send_calls) == 1                   # the helper ran on: the new run uploads


def test_a_run_survives_the_pc_shutting_down_inside_the_five_minutes(tmp_path):
    first = Scenario(tmp_path, one_run())            # the belt stops at ~29.5 s
    assert first.run(until=60) is None               # shut down at 60 s: the helper is gone
    assert first.send_calls == []
    assert (tmp_path / "open-run.json").exists()
    again = Scenario(tmp_path, [], game=False)       # the next launch
    again.run(until=300)
    assert len(again.send_calls) == 1
    assert again.send_calls[0][4]["distanceMi"] == 0.04   # 8 km/h for ~29 s
    assert not (tmp_path / "open-run.json").exists()


# ---------------------------------------------------------------- the belt share


class FakeBeltShare:
    def __init__(self):
        self.published, self.closed = [], 0

    def publish(self, mph, moving):
        self.published.append((round(mph, 6), moving))

    def close(self):
        self.closed += 1


def belt_reading(kmh, t=T0):
    return TreadmillReading(t, kmh, None, None, None, None)


def belt_app(tmp_path):
    s = Scenario(tmp_path, [])
    s.deps.belt_share = FakeBeltShare()
    return s, app_mod.App(s.deps)


def test_each_reading_shares_its_speed_in_mph(tmp_path):
    s, app = belt_app(tmp_path)
    app._on_reading(belt_reading(8.04672))
    app._on_reading(belt_reading(0))
    assert s.deps.belt_share.published == [(5.0, True), (0.0, False)]


def test_a_reading_without_a_speed_shares_the_last_known_one(tmp_path):
    s, app = belt_app(tmp_path)
    app._on_reading(belt_reading(8.04672))
    app._on_reading(belt_reading(None))
    assert s.deps.belt_share.published == [(5.0, True), (5.0, True)]


def test_losing_the_link_shares_a_stopped_belt(tmp_path):
    s, app = belt_app(tmp_path)
    app._link_up()
    app._on_reading(belt_reading(8.04672))
    app._link_down()
    assert s.deps.belt_share.published[-1] == (0.0, False)


def test_shutting_down_closes_the_belt_share_once(tmp_path):
    s = Scenario(tmp_path, [], game=False)
    s.deps.belt_share = FakeBeltShare()
    assert s.run(until=600) is not None
    assert s.deps.belt_share.closed == 1
