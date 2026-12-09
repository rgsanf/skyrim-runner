import json
from datetime import timezone, timedelta
from pathlib import Path

from srhelper.belt import BeltTracker, FinishedRun, RunEnded
from srhelper.ftms import parse_treadmill_data
from srhelper.gamelog import (
    COMBAT, DEAD, LOADING, MOUNTED, PAUSED, SITTING, GameSession, Kill, Sample,
)
from srhelper.join import build_upload
from srhelper.outbox import Outbox

SAMPLE = Path(__file__).parent / ".." / ".." / ".." / "fixtures" / "tracked-run.sample.json"
T0 = 1_000_000.0  # whole second
WS = 60  # on the map


def make_run(duration=600.0, started=T0, calories=95, distance=0.83, speeds=None):
    n = int(duration)
    samples = speeds or [(started + i, 5.0, 2.0) for i in range(n + 1)]
    return FinishedRun(
        started_at=started, ended_at=started + duration, duration_s=duration,
        distance_mi=distance, incline_avg=2.04, climb_ft=130.4, calories=calories,
        samples=samples, combat_extended=False,
    )


def game(samples=(), kills=(), hits=(), loads=()):
    """Kills are times (unnamed) or Kill(t, name)."""
    ks = [k if isinstance(k, Kill) else Kill(k, None) for k in kills]
    return GameSession(samples=list(samples), kills=ks, hits=list(hits),
                       loads=list(loads), ended=True)


def smp(dt, x=0, y=0, z=0, ws=WS, f=0, base=T0):
    return Sample(t=base + dt, ws=ws, x=x, y=y, z=z, f=f)


def build(run=None, g=None):
    return build_upload(run or make_run(), g or game(), "id", timezone.utc)


def test_track_splits_at_load_and_at_a_teleport_jump():
    samples = [smp(i, x=i * 10) for i in range(4)]            # 0..3
    samples += [smp(i, x=i * 10) for i in range(4, 8)]        # 4..7, load between 3 and 4
    samples += [smp(i, x=50000 + i) for i in range(8, 12)]    # jump at 8
    up = build(g=game(samples, loads=[3.5 + T0]))
    track = up["track"]
    assert [len(p) for p in track] == [4, 4, 4]
    assert track[0][0] == [0, 0, 0, 0]
    assert track[2][0][1] == 50008


def test_interior_stretch_splits_the_line_but_time_still_counts():
    samples = [smp(i, x=i) for i in range(3)]
    samples += [smp(i, x=i, ws=999) for i in range(3, 6)]  # interior
    samples += [smp(i, x=i) for i in range(6, 9)]
    up = build(g=game(samples))
    assert [[p[0] for p in piece] for piece in up["track"]] == [[0, 1, 2], [6, 7, 8]]
    assert up["durationSec"] == 600


def test_excluded_flags_are_not_drawable():
    for flag in (PAUSED, LOADING, MOUNTED, SITTING, DEAD):
        samples = [smp(0), smp(1), smp(2, f=flag), smp(3), smp(4)]
        up = build(g=game(samples))
        assert [[p[0] for p in pc] for pc in up["track"]] == [[0, 1], [3, 4]], flag


def test_gap_over_five_seconds_splits():
    samples = [smp(0), smp(1), smp(7), smp(8)]
    assert [len(p) for p in build(g=game(samples))["track"]] == [2, 2]


def test_fights_are_merged_counted_and_blips_dropped():
    c = lambda dt: smp(dt, x=100 + dt, f=COMBAT)
    samples = [c(10), c(11), c(12), c(14), c(15), c(16), c(17), c(18)]  # one fight 10..18, gap 2 merged
    samples += [c(100), c(101)]                                         # blip, dropped
    samples += [c(200), c(201)]                                         # blip with a hit, kept
    kills = [T0 + 17.9, T0 + 19.9]   # 17.9 inside; 19.9 within end+2 slack
    hits = [T0 + 12.0, T0 + 13.0, T0 + 201.0, T0 + 50.0]
    up = build(g=game(samples, kills=kills, hits=hits))
    assert up["fights"] == [
        {"startSec": 10, "endSec": 18, "x": 110, "y": 0, "z": 0, "onMap": True, "kills": 2, "hits": 2},
        {"startSec": 200, "endSec": 201, "x": 300, "y": 0, "z": 0, "onMap": True, "kills": 0, "hits": 1},
    ]


def test_kill_just_past_slack_is_not_counted_and_boundary_is_inclusive():
    c = lambda dt: smp(dt, f=COMBAT)
    samples = [c(10), c(11), c(12), c(13), c(14), c(15)]
    up = build(g=game(samples, kills=[T0 + 17.0, T0 + 17.01, T0 + 8.0, T0 + 7.99]))
    assert up["fights"][0]["kills"] == 2


def test_events_between_fights_count_toward_the_nearer_one():
    c = lambda dt: smp(dt, f=COMBAT)
    samples = [c(i) for i in range(10, 16)] + [c(i) for i in range(20, 26)]  # end 15, start 20
    up = build(g=game(samples, hits=[T0 + 17.0, T0 + 18.0, T0 + 17.5]))
    assert [f["hits"] for f in up["fights"]] == [1, 1]  # 17.5 is in neither slack window


def test_fight_starting_outside_window_is_dropped_but_ending_past_is_clamped():
    c = lambda dt: smp(dt, f=COMBAT)
    run = make_run(duration=100.0)
    before = [c(-10 + i) for i in range(6)]
    starts_in = [c(95 + i) for i in range(200)]  # runs far past the end
    up = build(run, game(before + starts_in))
    assert len(up["fights"]) == 1
    f = up["fights"][0]
    assert f["startSec"] == 95
    assert f["endSec"] == 100 + 60


def test_fight_starting_up_to_60s_after_the_run_is_kept_and_clamped():
    c = lambda dt: smp(dt, f=COMBAT)
    run = make_run(duration=100.0)                              # span 100: the site allows 160
    at_limit = [c(160 + i) for i in range(10)]                  # starts at ended_at + 60
    up = build(run, game(at_limit, kills=[T0 + 161, T0 + 168]))
    assert up["fights"] == [{"startSec": 160, "endSec": 160, "x": 0, "y": 0, "z": 0,
                             "onMap": True, "kills": 2, "hits": 0}]
    up = build(run, game([c(161 + i) for i in range(10)]))      # one second later: dropped
    assert up["fights"] == []


def test_fight_on_unmapped_position_is_off_map():
    samples = [smp(i, ws=999, f=COMBAT) for i in range(10, 16)]
    f = build(g=game(samples))["fights"][0]
    assert f["onMap"] is False


def test_fight_onmap_false_when_first_sample_excluded_flag():
    samples = [smp(i, f=COMBAT | (SITTING if i == 10 else 0)) for i in range(10, 16)]
    assert build(g=game(samples))["fights"][0]["onMap"] is False


def test_fight_with_out_of_world_position_is_clamped_valid():
    # position outside +-400000 would be refused by the site; fight keeps going without the point
    samples = [smp(i, x=500_000, f=COMBAT) for i in range(10, 16)]
    up = build(g=game(samples))
    assert len(up["fights"]) == 1
    for f in up["fights"]:
        assert abs(f["x"]) <= 400_000


def test_fights_capped_at_500():
    samples = []
    for k in range(600):
        base = k * 20
        samples += [smp(base + i, f=COMBAT) for i in range(6)]
    run = make_run(duration=600 * 20 + 100.0)
    up = build(run, game(samples))
    assert len(up["fights"]) == 500
    assert up["fights"][0]["startSec"] == 0


def test_series_has_one_value_per_5s_and_equal_lengths():
    up = build()
    s = up["series"]
    assert s["stepSec"] == 5
    assert len(s["speedMph"]) == len(s["inclinePct"]) == 121
    assert s["speedMph"][0] == 5.0 and s["inclinePct"][0] == 2.0


def test_series_uses_last_sample_at_or_before_and_zero_while_paused():
    samples = [(T0 + i, 0.0 if 10 <= i < 20 else 6.0, 1.26) for i in range(31)]
    up = build(make_run(duration=30.0, speeds=samples))
    assert up["series"]["speedMph"] == [6.0, 6.0, 0.0, 0.0, 6.0, 6.0, 6.0]
    assert up["series"]["inclinePct"][0] == 1.3


def test_series_before_first_sample_uses_first_sample():
    samples = [(T0 + 3 + i, 4.0, 1.0) for i in range(10)]
    up = build(make_run(duration=12.0, speeds=samples))
    assert up["series"]["speedMph"][0] == 4.0


def test_series_clamped_and_capped():
    samples = [(T0 + i, 45.0, 20.0) for i in range(11)]
    up = build(make_run(duration=10.0, speeds=samples))
    assert up["series"]["speedMph"] == [30, 30, 30]
    assert up["series"]["inclinePct"] == [15, 15, 15]
    n = 5 * 30000 + 20
    big = make_run(duration=float(n), speeds=[(T0, 5.0, 0.0)])
    assert len(build(big)["series"]["speedMph"]) <= 30000


def test_samples_outside_the_run_window_are_ignored():
    samples = [smp(-5), smp(-4), smp(1), smp(2), smp(601), smp(602)]
    up = build(g=game(samples))
    assert up["track"] == [[[1, 0, 0, 0], [2, 0, 0, 0]]]


def test_samples_unsorted_are_sorted():
    samples = [smp(3), smp(1), smp(2)]
    assert [p[0] for p in build(g=game(samples))["track"][0]] == [1, 2, 3]


def test_pieces_with_fewer_than_two_points_are_dropped():
    samples = [smp(0), smp(1, ws=999), smp(2), smp(3, ws=999), smp(4), smp(5)]
    assert build(g=game(samples))["track"] == [[[4, 0, 0, 0], [5, 0, 0, 0]]]


def test_out_of_world_points_are_dropped():
    samples = [smp(0), smp(1), smp(2, x=400_001), smp(3, z=100_001), smp(4), smp(5)]
    up = build(g=game(samples))
    pts = [p[0] for pc in up["track"] for p in pc]
    assert pts == [0, 1, 4, 5]


def test_thinning_over_30000_points():
    n = 70000
    samples = [Sample(t=T0 + i * 0.5, ws=WS, x=i % 1000, y=0, z=0, f=0) for i in range(n)]
    run = make_run(duration=n * 0.5)
    up = build(run, game(samples))
    pts = [p for pc in up["track"] for p in pc]
    assert 0 < len(pts) <= 30000
    # every piece still ends on its last point
    last_t = max(p[0] for p in pts)
    assert last_t >= int(n * 0.5) - 1
    for pc in up["track"]:
        assert [p[0] for p in pc] == sorted(p[0] for p in pc)


def test_times_are_whole_seconds_and_relative_to_floor_of_start():
    start = T0 + 0.7
    run = make_run(duration=100.3, started=start)
    samples = [Sample(t=start + 0.2, ws=WS, x=1, y=2, z=3, f=0),
               Sample(t=start + 1.2, ws=WS, x=4, y=5, z=6, f=0)]
    up = build(run, game(samples))
    # floor(start) = T0; t - T0 = 0.9 -> 1, 1.9 -> 2
    assert up["track"] == [[[1, 1, 2, 3], [2, 4, 5, 6]]]
    assert up["startedAt"] == "1970-01-12T13:46:40Z"
    assert up["endedAt"] == "1970-01-12T13:48:21Z"  # ceil(T0 + 101.0)


def test_payload_scalars_round_and_clamp():
    run = make_run(duration=90000.0, distance=0.834, speeds=[(T0, 5.0, 0.0)])
    run.incline_avg = 15.7
    run.climb_ft = 130.6
    run.calories = 20000
    up = build(run)
    assert up["distanceMi"] == 0.83
    assert up["durationSec"] == 86400
    assert up["inclinePct"] == 15
    assert up["climbFt"] == 131 and isinstance(up["climbFt"], int)
    assert up["calories"] == 10000
    assert up["v"] == 1


def test_no_heart_rate_even_when_the_treadmill_sends_it():
    # FTMS packets with the heart-rate flag (0x0100): speed 8 km/h, 140 bpm, elapsed time.
    tracker = BeltTracker()
    events = []
    for i in range(120):
        data = bytes([0x00, 0x05, 0x20, 0x03, 140]) + i.to_bytes(2, "little")
        events += tracker.feed(parse_treadmill_data(T0 + i, data))
    events += tracker.tick(T0 + 119 + 300, False)
    run = [e.run for e in events if isinstance(e, RunEnded)][0]
    up = build(run)
    assert up is not None and "avgHr" not in up


def test_fight_foes_name_the_kills_most_first():
    c = lambda dt: smp(dt, f=COMBAT)
    samples = [c(i) for i in range(10, 20)]
    kills = [Kill(T0 + 11, "Wolf"), Kill(T0 + 12, "Frost Troll"), Kill(T0 + 13, "Wolf"), Kill(T0 + 14, None)]
    fight = build(g=game(samples, kills=kills))["fights"][0]
    assert fight["kills"] == 4
    assert fight["foes"] == [{"name": "Wolf", "n": 2}, {"name": "Frost Troll", "n": 1}]


def test_foes_tie_on_count_go_by_name_and_same_time_kills_sort_safely():
    c = lambda dt: smp(dt, f=COMBAT)
    samples = [c(i) for i in range(10, 20)]
    same = T0 + 12
    kills = [Kill(same, "Wolf"), Kill(same, None), Kill(same, "Bear"), Kill(T0 + 11, "Bandit")]
    fight = build(g=game(samples, kills=kills))["fights"][0]
    assert fight["kills"] == 4
    assert fight["foes"] == [{"name": "Bandit", "n": 1}, {"name": "Bear", "n": 1}, {"name": "Wolf", "n": 1}]


def test_a_fight_with_only_unnamed_kills_has_no_foes():
    c = lambda dt: smp(dt, f=COMBAT)
    fight = build(g=game([c(i) for i in range(10, 20)], kills=[T0 + 11, T0 + 12]))["fights"][0]
    assert fight["kills"] == 2 and "foes" not in fight


def test_each_kill_is_named_in_exactly_one_fight():
    c = lambda dt: smp(dt, f=COMBAT)
    samples = [c(i) for i in range(10, 16)] + [c(i) for i in range(20, 26)]   # end 15, start 20
    kills = [Kill(T0 + 17.0, "Wolf"), Kill(T0 + 18.0, "Bear"), Kill(T0 + 21.0, "Wolf")]
    fights = build(g=game(samples, kills=kills))["fights"]
    assert sum(f["kills"] for f in fights) == 3
    named = [(foe["name"], foe["n"]) for f in fights for foe in f.get("foes", [])]
    assert sorted(named) == [("Bear", 1), ("Wolf", 1), ("Wolf", 1)]
    for f in fights:
        assert sum(foe["n"] for foe in f.get("foes", [])) <= f["kills"]


def test_a_fight_names_at_most_50_kinds_of_foe():
    c = lambda dt: smp(dt, f=COMBAT)
    kills = [Kill(T0 + 11 + i * 0.01, f"Foe {i:02d}") for i in range(51)] + [Kill(T0 + 12, "Foe 50")]
    fight = build(g=game([c(i) for i in range(10, 20)], kills=kills))["fights"][0]
    assert fight["kills"] == 52
    assert len(fight["foes"]) == 50 and fight["foes"][0] == {"name": "Foe 50", "n": 2}


def test_odd_names_round_trip_through_the_outbox(tmp_path):
    odd = 'Bob "the\\Wolf"\nKing \U0001F43A'
    c = lambda dt: smp(dt, f=COMBAT)
    up = build(g=game([c(i) for i in range(10, 20)], kills=[Kill(T0 + 11, odd)]))
    box = Outbox(tmp_path)
    box.add("id", up)
    [(_, payload)] = box.pending()
    assert payload["fights"][0]["foes"] == [{"name": odd, "n": 1}]


def test_zero_distance_or_duration_returns_none():
    assert build(make_run(distance=0.004)) is None
    assert build(make_run(duration=0.4)) is None
    assert build(make_run(duration=0.6)) is not None


def test_date_is_local_date_in_tz():
    run = make_run(started=1_796_703_000.0)  # 2026-12-08T03:30:00Z
    plus = build_upload(run, game(), "i", timezone(timedelta(hours=-8)))
    assert plus["date"] == "2026-12-07"
    utc = build_upload(run, game(), "i", timezone.utc)
    assert utc["date"] == "2026-12-08"
    assert build_upload(run, game(), "i", None)["date"]


def test_payload_has_exactly_the_keys_of_the_sample_fixture():
    expected = json.loads(SAMPLE.read_text(encoding="utf-8"))
    c = lambda dt: smp(dt, f=COMBAT)
    up = build(g=game([smp(0), smp(1)] + [c(i) for i in range(10, 16)], hits=[T0 + 11]))
    assert set(up) == set(expected)
    assert set(up["series"]) == set(expected["series"])
    assert set(up["fights"][0]) == set(expected["fights"][0])
    assert len(up["track"][0][0]) == len(expected["track"][0][0])
    json.dumps(up)


def test_calories_absent_when_none():
    up = build(make_run(calories=None))
    assert "calories" not in up and "avgHr" not in up


def test_empty_game_session_gives_track_and_fights_empty():
    up = build()
    assert up["track"] == [] and up["fights"] == []


def test_many_small_pieces_still_fit_the_point_cap():
    n = 20000  # 2-point pieces, 10 s apart: 40000 points before the cap
    samples = []
    for k in range(n):
        base = k * 12
        samples += [Sample(t=T0 + base, ws=WS, x=0, y=0, z=0, f=0),
                    Sample(t=T0 + base + 1, ws=WS, x=1, y=0, z=0, f=0)]
    up = build(make_run(duration=n * 12.0), game(samples))
    pieces = up["track"]
    assert 0 < sum(len(p) for p in pieces) <= 30000
    assert all(len(p) >= 2 for p in pieces)
    assert pieces[0][0][0] == 0  # whole pieces dropped from the end


def test_fight_kills_and_hits_are_capped_at_10000():
    samples = [smp(i, f=COMBAT) for i in range(10, 16)]
    up = build(g=game(samples, hits=[T0 + 12.0] * 10001, kills=[T0 + 12.0] * 10002))
    f = up["fights"][0]
    assert f["hits"] == 10000 and f["kills"] == 10000
