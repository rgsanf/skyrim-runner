"""open-run.json: the open run on disk, so a quit-and-shutdown inside the 5 minutes loses nothing."""
import dataclasses
import json
import logging

import pytest

from srhelper import checkpoint
from srhelper.belt import BeltTracker, FinishedRun

ID = "0f0f0f0f-0000-4000-8000-000000000000"


def a_run(**kw):
    base = dict(started_at=1000.0, ended_at=1600.0, duration_s=600.0, distance_mi=1.25,
                incline_avg=1.5, climb_ft=99.0, calories=100,
                samples=[(1000.0 + i, 5.0, 1.5) for i in range(601)], combat_extended=False)
    base.update(kw)
    return FinishedRun(**base)


def test_save_then_load_round_trips(tmp_path):
    counters = {"distance_m": 2012, "elapsed_s": 600, "kcal": 100}
    checkpoint.save(tmp_path, ID, a_run(), counters, now=1700.0)
    data = json.loads((tmp_path / "open-run.json").read_text(encoding="utf-8"))
    assert data["v"] == 1 and data["saved_at"] == 1700.0 and data["id"] == ID
    assert data["counters"] == counters
    assert data["run"] == json.loads(json.dumps(dataclasses.asdict(a_run())))
    saved = checkpoint.load(tmp_path)
    assert saved.run == a_run() and saved.id == ID and saved.counters == counters
    assert saved.fresh(1700.0 + 6 * 3600 - 1) and not saved.fresh(1700.0 + 6 * 3600)
    assert [p.name for p in tmp_path.iterdir()] == ["open-run.json"]   # no temp file left


def test_a_checkpoint_from_before_heart_rate_was_dropped_still_loads(tmp_path):
    for old in (128, None, "junk"):
        checkpoint.save(tmp_path, ID, a_run(), {}, now=1700.0)
        path = tmp_path / "open-run.json"
        data = json.loads(path.read_text(encoding="utf-8"))
        data["run"]["avg_hr"] = old
        path.write_text(json.dumps(data), encoding="utf-8")
        saved = checkpoint.load(tmp_path)
        assert saved is not None and saved.run == a_run()


def test_a_tracker_snapshot_survives_the_round_trip(tmp_path):
    from srhelper.ftms import TreadmillReading
    tr = BeltTracker()
    for i in range(60):
        tr.feed(TreadmillReading(100.0 + i, 8.0, 2.5, 10 * i, i, i // 10))
    tr.tick(165.0, False)
    checkpoint.save(tmp_path, ID, tr.snapshot(), tr.counter_baseline(), now=165.0)
    saved = checkpoint.load(tmp_path)
    assert saved.run == tr.snapshot()
    assert saved.counters == {"distance_m": 590, "elapsed_s": 59, "kcal": 5}


def test_no_checkpoint_is_none(tmp_path):
    assert checkpoint.load(tmp_path) is None


@pytest.mark.parametrize("text", [
    "{oops",
    "[]",
    json.dumps({"v": 2, "saved_at": 5, "run": {}}),
    json.dumps({"v": 1, "saved_at": 5, "run": {"started_at": "soon"}}),
    json.dumps({"v": 1, "saved_at": 5, "run": dict(dataclasses.asdict(a_run()), samples=[[1, 2]])}),
    json.dumps({"v": 1, "saved_at": 5, "run": dict(dataclasses.asdict(a_run()), ended_at=1.0)}),
    json.dumps({"v": 1, "saved_at": 5, "run": dict(dataclasses.asdict(a_run()), calories=1.5)}),
])
def test_malformed_checkpoints_raise(tmp_path, text):
    (tmp_path / "open-run.json").write_text(text, encoding="utf-8")
    with pytest.raises(checkpoint.Malformed):
        checkpoint.load(tmp_path)


def test_lenient_about_id_and_counters(tmp_path):
    data = {"v": 1, "saved_at": 5, "id": "not-a-uuid", "run": dataclasses.asdict(a_run()),
            "counters": {"distance_m": -1, "elapsed_s": "x", "kcal": 7}}
    (tmp_path / "open-run.json").write_text(json.dumps(data), encoding="utf-8")
    saved = checkpoint.load(tmp_path)
    assert saved.id is None
    assert saved.counters == {"distance_m": None, "elapsed_s": None, "kcal": 7}


def test_quarantine_moves_it_to_rejected_named_by_saved_at_or_now(tmp_path):
    (tmp_path / "open-run.json").write_text("{oops", encoding="utf-8")
    dest = checkpoint.quarantine(tmp_path, 1234.5, now=9999.0)
    assert dest == tmp_path / "outbox" / "rejected" / "open-run.1234.json"
    assert dest.read_text(encoding="utf-8") == "{oops"
    assert not (tmp_path / "open-run.json").exists()
    (tmp_path / "open-run.json").write_text("{oops", encoding="utf-8")
    assert checkpoint.quarantine(tmp_path, None, now=9999.0).name == "open-run.9999.json"


class Errors:
    def __init__(self):
        self.seen = []

    def __call__(self, where, exc):
        self.seen.append((where, exc))


def paused_tracker():
    from srhelper.ftms import TreadmillReading
    tr = BeltTracker()
    for i in range(30):
        tr.feed(TreadmillReading(100.0 + i, 8.0, 0.0, None, None, None))
    tr.tick(140.0, False)
    return tr


def test_keeper_saves_when_due_or_every_60s_and_releases_its_own_run(tmp_path):
    k = checkpoint.Keeper(tmp_path, Errors())
    tr = paused_tracker()
    k.step(ID, tr, now=140.0)                      # first step of an open run: saved
    assert checkpoint.load(tmp_path).saved_at == 140.0
    k.step(ID, tr, now=170.0)                      # not due, under 60 s
    assert checkpoint.load(tmp_path).saved_at == 140.0
    k.due = True
    k.step(ID, tr, now=171.0)                      # a Paused event asked
    assert checkpoint.load(tmp_path).saved_at == 171.0
    k.step(ID, tr, now=231.0)                      # 60 s later
    assert checkpoint.load(tmp_path).saved_at == 231.0
    k.release("some-other-run")
    assert (tmp_path / "open-run.json").exists()
    k.release(ID)
    assert not (tmp_path / "open-run.json").exists()


def test_keeper_does_not_overwrite_an_ended_run_still_on_its_way_to_the_outbox(tmp_path):
    k = checkpoint.Keeper(tmp_path, Errors())
    tr = paused_tracker()
    k.save(ID, tr, now=140.0)
    k.ended(ID)                                     # ended; not yet in the outbox
    other = "1f1f1f1f-0000-4000-8000-000000000000"
    k.due = True
    k.step(other, tr, now=141.0)
    assert checkpoint.load(tmp_path).id == ID and k.due
    k.finished(ID)
    k.step(other, tr, now=142.0)
    assert checkpoint.load(tmp_path).id == other


def test_keeper_logs_write_errors_and_never_raises(tmp_path):
    errors = Errors()
    blocker = tmp_path / "file"
    blocker.write_text("x", encoding="utf-8")
    k = checkpoint.Keeper(blocker / "sub", errors)  # a folder under a file: can't be created
    k.save(ID, paused_tracker(), now=140.0)
    assert errors.seen and k.on_disk is None


def test_keeper_recover_moves_a_malformed_checkpoint_aside(tmp_path, caplog):
    (tmp_path / "open-run.json").write_text(json.dumps({"v": 1, "saved_at": 1234, "run": 7}),
                                            encoding="utf-8")
    k = checkpoint.Keeper(tmp_path, Errors())
    with caplog.at_level(logging.WARNING, logger="srhelper"):
        assert k.recover(now=5000.0, new_id=lambda: ID) is None
    assert (tmp_path / "outbox" / "rejected" / "open-run.1234.json").exists()
    assert "open-run.json" in caplog.text


def test_keeper_recover_adopts_the_file_and_fills_a_missing_id(tmp_path):
    data = {"v": 1, "saved_at": 5, "run": dataclasses.asdict(a_run())}
    (tmp_path / "open-run.json").write_text(json.dumps(data), encoding="utf-8")
    k = checkpoint.Keeper(tmp_path, Errors())
    saved = k.recover(now=10.0, new_id=lambda: ID)
    assert saved.id == ID and k.on_disk == ID and saved.run == a_run()
    k.release(ID)
    assert not (tmp_path / "open-run.json").exists()
