"""The local archive: every run the helper builds is kept as archive/<run id>.json."""

import json
import logging
import re

from srhelper.uploads import Uploads
from test_app import Scenario, burst, one_run


def archived(tmp_path):
    return sorted((tmp_path / "archive").glob("*.json"))


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def test_a_finished_run_is_archived_as_the_uploaded_payload(tmp_path):
    s = Scenario(tmp_path, one_run(), pause_end_s=60)
    s.run(until=200)
    files = archived(tmp_path)
    assert len(files) == 1 and len(s.send_calls) == 1
    run_id, payload = s.send_calls[0][3], s.send_calls[0][4]
    assert files[0].name == f"{run_id}.json"
    assert read(files[0]) == payload


def test_the_archive_is_written_when_the_site_is_down(tmp_path):
    s = Scenario(tmp_path, one_run(), pause_end_s=60, send_result="retry")
    s.run(until=200)
    assert len(archived(tmp_path)) == 1
    assert len(s.outbox.pending()) == 1


def test_the_archive_is_written_when_the_key_is_refused(tmp_path):
    s = Scenario(tmp_path, one_run(), pause_end_s=60, send_result="unauthorized")
    s.run(until=200)
    assert len(archived(tmp_path)) == 1


def test_the_archive_is_written_before_the_first_upload_attempt(tmp_path):
    s = Scenario(tmp_path, one_run(), pause_end_s=60)
    seen = []
    real = s.deps.send

    def send(url, k, id, payload):
        seen.append((tmp_path / "archive" / f"{id}.json").exists())
        return real(url, k, id, payload)

    s.deps.send = send
    s.run(until=200)
    assert seen == [True]


def test_a_run_with_no_distance_writes_no_archive(tmp_path):
    from test_app import reading
    events = [(0, "connected", None), (1, "reading", reading(8.0))]
    s = Scenario(tmp_path, events, pause_end_s=30)
    s.run(until=200)
    assert s.send_calls == []
    assert not (tmp_path / "archive").exists()


def test_a_file_named_archive_costs_the_run_nothing(tmp_path, caplog):
    (tmp_path / "archive").write_text("in the way", encoding="utf-8")
    s = Scenario(tmp_path, one_run(), pause_end_s=60, send_result=["retry", "ok"])
    with caplog.at_level(logging.INFO, logger="srhelper"):
        s.run(until=400)
    assert len(s.send_calls) == 2                       # uploaded, then retried from the outbox
    assert s.outbox.pending() == []
    assert caplog.text.count("archiving a run") == 1
    assert (tmp_path / "archive").read_text(encoding="utf-8") == "in the way"


def test_archive_files_are_kept_by_later_runs_and_by_outbox_sends(tmp_path):
    old = tmp_path / "archive"
    old.mkdir()
    (old / "old.json").write_text('{"keep": true}', encoding="utf-8")
    events = [(0, "connected", None)] + burst(0.5, 30) + burst(200, 30)
    s = Scenario(tmp_path, events, pause_end_s=60)
    s.run(until=400)
    names = {p.name for p in archived(tmp_path)}
    assert len(s.send_calls) == 2 and s.outbox.pending() == []
    assert "old.json" in names and len(names) == 3
    assert read(old / "old.json") == {"keep": True}


def test_no_temp_file_is_left_beside_the_archive(tmp_path):
    s = Scenario(tmp_path, one_run(), pause_end_s=60)
    s.run(until=200)
    assert [p.suffix for p in (tmp_path / "archive").iterdir()] == [".json"]


def test_the_archive_keeps_non_ascii_text_as_utf8(tmp_path):
    u = Uploads(Scenario(tmp_path).deps, None, lambda w, e: None)
    u._archive("a" * 8 + "-0000-4000-8000-" + "0" * 12, {"s": "é"})
    text = next((tmp_path / "archive").iterdir()).read_text(encoding="utf-8")
    assert "é" in text


def test_run_ids_from_the_generator_are_safe_filenames():
    import uuid
    from srhelper.app import Deps
    default = Deps.__dataclass_fields__["new_id"].default
    assert re.fullmatch(r"[0-9a-f-]{36}", default())
    assert uuid.UUID(default())


def test_an_unsafe_run_id_never_reaches_the_archive(tmp_path):
    errors = []
    u = Uploads(Scenario(tmp_path).deps, None, lambda w, e: errors.append(w))
    for bad in ("../evil", "a/b", "a\b", "", "C:x", "x" * 200, "a.json\x00"):
        u._archive(bad, {"n": 1})
    assert not (tmp_path / "archive").exists()
    assert not (tmp_path.parent / "evil.json").exists()
    assert errors == ["archiving a run"] * 7
