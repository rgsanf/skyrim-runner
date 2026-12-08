import json
from pathlib import Path

import pytest

from srhelper.belt import BeltTracker, Paused, Resumed, RunEnded, RunStarted
from srhelper.ftms import TreadmillReading, parse_treadmill_data

FIXTURE = Path(__file__).parent / "fixtures" / "ftms-session1.jsonl"
T0 = 1796703410.129


def load(shift_after=None, shift=0.0):
    """Fixture lines as ('r', reading) / ('d', t) items."""
    items = []
    for line in FIXTURE.read_text(encoding="utf-8").splitlines():
        d = json.loads(line)
        t = d["t"]
        if shift_after is not None and t - T0 > shift_after:
            t += shift
        if "hex" in d:
            items.append(("r", parse_treadmill_data(t, bytes.fromhex(d["hex"]))))
        elif d["event"] == "disconnected":
            items.append(("d", t))
    return items


def play(items, tracker=None, upto=None):
    tracker = tracker or BeltTracker()
    events = []
    for kind, v in items:
        t = v.t if kind == "r" else v
        if upto is not None and t - T0 > upto:
            break
        events += tracker.feed(v) if kind == "r" else tracker.disconnected(v)
    return tracker, events


def reading(t, speed=6.0, incline=0.0, distance=None, elapsed=None, kcal=None, hr=None):
    return TreadmillReading(t, speed, incline, distance, elapsed, kcal, hr)


def run_of(events):
    ended = [e.run for e in events if isinstance(e, RunEnded)]
    assert len(ended) == 1
    return ended[0]


def kinds(events):
    return [type(e).__name__ for e in events]


def test_whole_fixture_is_one_run_with_expected_totals():
    tracker, events = play(load())
    assert kinds(events) == ["RunStarted", "Paused", "Resumed", "Paused", "Resumed", "Paused", "Resumed", "Paused"]
    events += tracker.tick(T0 + 721.7 + 300, False)
    run = run_of(events)
    assert run.distance_mi == pytest.approx(0.4971, abs=0.0001)
    assert run.duration_s == 419
    assert run.calories == 57
    assert run.avg_hr == 73
    assert run.climb_ft == pytest.approx(47.7, abs=1)
    assert run.incline_avg == pytest.approx(1.73, abs=0.05)
    assert run.started_at == pytest.approx(T0 + 0.1 - 32, abs=0.1)
    assert run.ended_at == pytest.approx(T0 + 721.7, abs=0.1)
    assert not run.combat_extended


def test_totals_match_the_treadmill():
    # 740 m before the power cycle plus 60 m after it, not just the last counter
    tracker, events = play(load())
    events += tracker.tick(T0 + 721.7 + 300, False)
    assert run_of(events).distance_mi == pytest.approx(800 / 1609.344, abs=0.01)


def test_one_run_with_a_short_pause():
    tracker, events = play(load(), upto=250)
    assert kinds(events) == ["RunStarted", "Paused", "Resumed"]
    assert events[1].t == pytest.approx(T0 + 207.2, abs=0.1)
    assert events[2].t == pytest.approx(T0 + 241.6, abs=0.1)


def test_stop_then_restart_within_5_min_is_one_run():
    tracker, events = play(load(), upto=340)
    assert kinds(events) == ["RunStarted", "Paused", "Resumed", "Paused", "Resumed"]
    assert not any(isinstance(e, RunEnded) for e in events)


def test_tick_during_silence_gives_same_boundaries():
    items = load()
    tracker = BeltTracker()
    events = []
    last_t = None
    for kind, v in items:
        t = v.t if kind == "r" else v
        if last_t is not None:
            s = last_t + 5
            while s < t:
                events += tracker.tick(s, False)
                s += 5
        events += tracker.feed(v) if kind == "r" else tracker.disconnected(v)
        last_t = t
    assert kinds(events) == ["RunStarted", "Paused", "Resumed", "Paused", "Resumed", "Paused", "Resumed", "Paused"]


def test_disconnect_pauses_never_ends():
    tracker = BeltTracker()
    tracker.feed(reading(0))
    tracker.feed(reading(0.66))
    events = tracker.disconnected(5)
    assert kinds(events) == ["Paused"] and events[0].t == 0.66
    assert tracker.disconnected(6) == []


def test_reconnect_continues_from_counters():
    # the power cycle: 2 packets without counters, then counters restart low
    tracker, events = play(load())
    events += tracker.tick(T0 + 721.7 + 300, False)
    run = run_of(events)
    assert run.duration_s == 360 + 59 and run.calories == 54 + 3


def test_counter_reset_adds_rather_than_subtracts():
    tracker = BeltTracker()
    tracker.feed(reading(0, distance=100, elapsed=10, kcal=5))
    tracker.feed(reading(1, distance=200, elapsed=20, kcal=8))
    tracker.feed(reading(2, distance=10, elapsed=1, kcal=0))
    tracker.feed(reading(3, distance=30, elapsed=3, kcal=1))
    run = run_of(tracker.tick(3 + 300, False))
    # first values count from 0: 200 + 10 + 20 m; 20 + 1 + 2 s; 8 + 0 + 1 kcal
    assert run.distance_mi == pytest.approx(230 / 1609.344)
    assert run.duration_s == 23
    assert run.calories == 9


def test_six_minutes_stopped_ends_the_run():
    tracker = BeltTracker()
    for i in range(10):
        tracker.feed(reading(100 + i * 0.66, speed=7.2, elapsed=i))
    last = 100 + 9 * 0.66
    assert tracker.tick(last + 2, False) == []
    ev = tracker.tick(last + 4, False)
    assert kinds(ev) == ["Paused"] and ev[0].t == last
    assert tracker.tick(last + 299, False) == []
    ev = tracker.tick(last + 300, False)
    run = run_of(ev)
    assert run.ended_at == last
    assert run.started_at == pytest.approx(100 - 0)  # elapsed 0 at first packet
    assert not run.combat_extended
    # a later reading starts a new run
    ev = tracker.feed(reading(last + 400))
    assert kinds(ev) == ["RunStarted"]


def test_long_silence_without_ticks_ends_and_restarts():
    tracker = BeltTracker()
    tracker.feed(reading(0))
    tracker.feed(reading(1))
    ev = tracker.feed(reading(400))
    assert kinds(ev) == ["Paused", "RunEnded", "RunStarted"]
    assert ev[1].run.ended_at == 1


def test_fixture_shifted_makes_two_runs():
    items = load(shift_after=553.3 - 0.0, shift=40)
    tracker, events = play(items)
    assert kinds(events).count("RunEnded") == 1
    events += tracker.tick(T0 + 761.7 + 300, False)
    runs = [e.run for e in events if isinstance(e, RunEnded)]
    assert len(runs) == 2
    assert runs[0].distance_mi == pytest.approx(740 / 1609.344, abs=0.0001)
    assert runs[0].duration_s == 360
    assert runs[1].distance_mi == pytest.approx(60 / 1609.344, abs=0.0001)
    assert runs[1].duration_s == 59


def test_combat_keeps_the_run_open():
    tracker = BeltTracker()
    tracker.feed(reading(0))
    tracker.feed(reading(1))
    tracker.tick(5, False)
    assert tracker.tick(100, True) == []
    assert tracker.tick(361, True) == []          # six minutes stopped, still fighting
    assert tracker.tick(365, False) == []
    assert tracker.tick(600, False) == []
    run = run_of(tracker.tick(361 + 300, False))
    assert run.ended_at == 1                      # never the combat end
    assert run.combat_extended


def test_combat_before_the_pause_does_not_extend():
    tracker = BeltTracker()
    tracker.feed(reading(0))
    tracker.feed(reading(1))
    tracker.tick(0.5, True)
    run = run_of(tracker.tick(301, False))
    assert not run.combat_extended


def test_no_counters_integrates_speed():
    tracker = BeltTracker()
    # 3.6 km/h = 1 m/s; 10 readings 1 s apart -> 9 s, 9 m; a 10 s hole is capped at 3 s
    for i in range(10):
        tracker.feed(reading(i, speed=3.6, incline=10.0))
    tracker.feed(reading(11.5, speed=3.6, incline=10.0))   # 2.5 s gap, no pause
    run = run_of(tracker.tick(11.5 + 300, False))
    assert run.duration_s == pytest.approx(11.5)
    assert run.distance_mi == pytest.approx(11.5 / 1609.344)
    assert run.climb_ft == pytest.approx(11.5 * 3.28084 * 0.1)
    assert run.incline_avg == pytest.approx(10.0)
    assert run.calories is None and run.avg_hr is None


def test_hr_out_of_range_ignored():
    tracker = BeltTracker()
    for i, hr in enumerate([20, 100, 110, 300, None]):
        tracker.feed(reading(i, hr=hr))
    assert run_of(tracker.tick(4 + 300, False)).avg_hr == 105


def test_samples_cover_moving_and_paused():
    tracker = BeltTracker()
    for i in range(0, 11):
        tracker.feed(reading(i, speed=1.609344, incline=2.0))
    for i in range(10, 14):
        tracker.feed(reading(100 + i, speed=1.609344, incline=2.0))
    # silence from 10 to 110 is a pause; run is still open
    run = run_of(tracker.tick(113 + 300, False))
    assert run.started_at == 0 and run.ended_at == 113
    assert len(run.samples) == 114
    assert run.samples[5] == (5, pytest.approx(1.0), 2.0)
    assert run.samples[50][1] == 0.0
    assert run.samples[112][1] == pytest.approx(1.0)


def test_samples_backdated_start_uses_first_reading():
    tracker = BeltTracker()
    tracker.feed(reading(100, speed=1.609344, elapsed=5))
    tracker.feed(reading(101, speed=1.609344, elapsed=6))
    run = run_of(tracker.tick(101 + 300, False))
    assert run.started_at == 95
    assert run.samples[0][1] == pytest.approx(1.0)
    assert len(run.samples) == 7


def test_reconnect_mid_run_continues_from_counters():
    tracker = BeltTracker()
    events = []
    for i in range(60):
        events += tracker.feed(reading(i, speed=7.2, distance=5 * i, elapsed=i + 1))
    events += tracker.disconnected(62)
    # 90 s later the console is still counting: it kept going while the link was down
    for i in range(30):
        t = 150 + i
        events += tracker.feed(reading(t, speed=7.2, distance=5 * (t - 30), elapsed=t - 30 + 1))
    events += tracker.tick(179 + 300, False)
    assert kinds(events) == ["RunStarted", "Paused", "Resumed", "Paused", "RunEnded"]
    run = run_of(events)
    final_distance, final_elapsed = 5 * (179 - 30), 179 - 30 + 1
    assert run.distance_mi == pytest.approx(final_distance / 1609.344)
    assert run.duration_s == final_elapsed


# ---------------------------------------------------------------- final review: C1

def walk(tracker, start, secs, **kw):
    """One reading a second while the belt moves; returns the events."""
    events = []
    for i in range(secs):
        events += tracker.feed(reading(start + i, **kw))
    return events


def test_end_now_ends_a_paused_run_at_its_last_moving_reading():
    tr = BeltTracker()
    events = walk(tr, 100, 60)
    events += tr.tick(165, False)                   # silent > 3 s: paused
    assert kinds(events) == ["RunStarted", "Paused"]
    ended = tr.end_now(170)                         # well inside the 5 minutes
    assert kinds(ended) == ["RunEnded"]
    assert ended[0].run.ended_at == 159
    assert ended[0].run.started_at == 100
    assert tr.end_now(171) == []                    # nothing open any more
    assert not tr.run_open


def test_end_now_is_a_noop_without_a_run_or_while_moving():
    tr = BeltTracker()
    assert tr.end_now(10) == []
    walk(tr, 100, 10)
    assert tr.end_now(110) == []                    # last reading 1 s ago: still moving
    assert tr.run_open


def test_end_now_notices_the_silence_itself():
    tr = BeltTracker()
    walk(tr, 100, 10)
    events = tr.end_now(120)                        # no tick saw the stop yet
    assert kinds(events) == ["Paused", "RunEnded"]
    assert events[1].run.ended_at == 109


def test_snapshot_is_the_run_as_if_it_ended_now_and_changes_nothing():
    tr = BeltTracker()
    assert tr.snapshot() is None
    for i in range(60):
        tr.feed(reading(100.5 + i, distance=10 * i, elapsed=i, kcal=i // 10, hr=120))
    tr.tick(165, False)
    snap = tr.snapshot()
    assert snap is not None and tr.run_open
    assert snap.ended_at == 159.5 and snap.distance_mi == pytest.approx(590 / 1609.344)
    final = [e.run for e in tr.end_now(170) if isinstance(e, RunEnded)][0]
    assert snap == final


def test_counter_baseline_reports_the_last_console_counters():
    tr = BeltTracker()
    assert tr.counter_baseline() == {"distance_m": None, "elapsed_s": None, "kcal": None}
    tr.feed(reading(100, distance=740, elapsed=360, kcal=54))
    assert tr.counter_baseline() == {"distance_m": 740, "elapsed_s": 360, "kcal": 54}


def test_a_seeded_baseline_stops_a_double_count():
    # The helper restarted while the console workout kept going: 740 m / 360 s / 54 kcal
    # already belong to the run the checkpoint saved.
    seeded = BeltTracker(baseline={"distance_m": 740, "elapsed_s": 360, "kcal": 54})
    fresh = BeltTracker()
    for tr in (seeded, fresh):
        for i in range(1, 61):
            tr.feed(reading(1000 + i, distance=740 + 10 * (i // 5), elapsed=360 + i, kcal=54 + i // 10))
    a = [e.run for e in seeded.end_now(1100) if isinstance(e, RunEnded)][0]
    b = [e.run for e in fresh.end_now(1100) if isinstance(e, RunEnded)][0]
    assert a.distance_mi == pytest.approx(120 / 1609.344)
    assert a.duration_s == 60 and a.calories == 6
    assert a.started_at == 1001                     # not backdated by the console's elapsed
    assert b.distance_mi == pytest.approx(860 / 1609.344)  # unseeded: counted twice
    assert b.duration_s == 420


def test_a_bad_baseline_value_is_ignored():
    tr = BeltTracker(baseline={"distance_m": -5, "elapsed_s": True, "kcal": "54"})
    assert tr.counter_baseline() == {"distance_m": None, "elapsed_s": None, "kcal": None}
