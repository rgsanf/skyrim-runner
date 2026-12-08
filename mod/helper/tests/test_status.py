import json
import os

from srhelper import status
from srhelper.status import StatusWriter


def read(d):
    return json.loads((d / "status.json").read_text(encoding="utf-8"))


def test_message_texts_match_formats_section_2():
    assert status.CONNECTED == "Skyrim Runner: treadmill connected"
    assert status.RUN_STARTED == "Skyrim Runner: run started"
    assert status.run_saved(2.5449) == "Skyrim Runner: run saved, 2.54 mi"
    assert status.run_saved(3) == "Skyrim Runner: run saved, 3.00 mi"
    assert status.SAVED_PENDING == "Skyrim Runner: run saved, will post when online"
    assert status.NOT_CONNECTED == "Skyrim Runner: treadmill not connected, not recording"
    assert status.DISCONNECTED == "Skyrim Runner: treadmill disconnected"
    assert status.NO_KEY == "Skyrim Runner: set the upload key in config.ini"
    assert status.REJECTED == "Skyrim Runner: site rejected the run, see helper.log"


def test_all_messages_fit_80_chars():
    for t in (status.CONNECTED, status.RUN_STARTED, status.run_saved(99.99),
              status.SAVED_PENDING, status.NOT_CONNECTED, status.DISCONNECTED,
              status.NO_KEY, status.REJECTED):
        assert len(t) <= 80


def test_seq_increases_and_file_is_valid_json(tmp_path):
    w = StatusWriter(tmp_path)
    for n in (1, 2, 3):
        w.say(f"msg {n}")
        assert read(tmp_path) == {"v": 1, "seq": n, "text": f"msg {n}"}
    assert [p.name for p in tmp_path.iterdir()] == ["status.json"]


def test_seq_continues_after_restart(tmp_path):
    StatusWriter(tmp_path).say("a")
    StatusWriter(tmp_path).say("b")
    assert read(tmp_path)["seq"] == 2


def test_unreadable_existing_file_starts_at_zero(tmp_path):
    (tmp_path / "status.json").write_text("{nope", encoding="utf-8")
    StatusWriter(tmp_path).say("a")
    assert read(tmp_path)["seq"] == 1


def test_text_truncated_to_80(tmp_path):
    StatusWriter(tmp_path).say("x" * 200)
    assert read(tmp_path)["text"] == "x" * 80


def test_replace_retries_then_succeeds(tmp_path, monkeypatch):
    real = os.replace
    calls = []

    def flaky(a, b):
        calls.append(1)
        if len(calls) < 3:
            raise PermissionError("locked")
        real(a, b)

    monkeypatch.setattr(status.os, "replace", flaky)
    monkeypatch.setattr(status.time, "sleep", lambda s: None)
    StatusWriter(tmp_path).say("hi")
    assert len(calls) == 3
    assert read(tmp_path)["text"] == "hi"


def test_replace_gives_up_without_raising(tmp_path, monkeypatch, caplog):
    def locked(a, b):
        raise PermissionError("locked")

    monkeypatch.setattr(status.os, "replace", locked)
    monkeypatch.setattr(status.time, "sleep", lambda s: None)
    StatusWriter(tmp_path).say("hi")
    assert not (tmp_path / "status.json").exists()
    assert list(tmp_path.iterdir()) == []  # temp file cleaned up
    assert "status" in caplog.text.lower()
