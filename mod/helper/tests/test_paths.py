import logging
import os
import subprocess
import time
import uuid
from logging.handlers import RotatingFileHandler
from pathlib import Path

from srhelper import paths


def test_tracker_dir_is_under_the_known_documents_folder(monkeypatch):
    monkeypatch.setattr(paths, "documents_dir", lambda: Path("D:/Docs"))
    assert paths.default_tracker_dir() == Path("D:/Docs") / "My Games" / "Skyrim VR" / "SKSE" / "SkyrimRunner"


def test_documents_dir_asks_windows_and_falls_back(monkeypatch):
    real = paths.documents_dir()
    assert real.is_absolute()
    monkeypatch.setattr(paths, "_known_documents", lambda: (_ for _ in ()).throw(OSError("no")))
    monkeypatch.setenv("USERPROFILE", "C:/Users/someone")
    assert paths.documents_dir() == Path("C:/Users/someone") / "Documents"


def test_cleanup_deletes_only_old_session_files(tmp_path):
    now = time.time()
    old, new, other = (tmp_path / n for n in ("old.jsonl", "new.jsonl", "keep.txt"))
    for f in (old, new, other):
        f.write_text("x", encoding="utf-8")
    for f in (old, other):
        os.utime(f, (now - 31 * 86400, now - 31 * 86400))
    os.utime(new, (now - 29 * 86400, now - 29 * 86400))
    assert paths.cleanup_sessions(tmp_path, now) == 1
    assert not old.exists() and new.exists() and other.exists()


def test_cleanup_tolerates_a_missing_folder(tmp_path):
    assert paths.cleanup_sessions(tmp_path / "nope", time.time()) == 0


def test_game_running_reads_tasklist(monkeypatch):
    def fake(out, code=0):
        return lambda *a, **k: subprocess.CompletedProcess(a, code, stdout=out, stderr="")

    monkeypatch.setattr(subprocess, "run", fake("SkyrimVR.exe   1234 Console   1  900,000 K\n"))
    assert paths.game_running() is True
    monkeypatch.setattr(subprocess, "run", fake("INFO: No tasks are running which match the specified criteria.\n"))
    assert paths.game_running() is False


def test_game_running_counts_a_failed_check_as_running(monkeypatch):
    def boom(*a, **k):
        raise subprocess.TimeoutExpired("tasklist", 10)

    monkeypatch.setattr(subprocess, "run", boom)
    assert paths.game_running() is True
    monkeypatch.setattr(subprocess, "run",
                        lambda *a, **k: subprocess.CompletedProcess(a, 1, stdout="", stderr="err"))
    assert paths.game_running() is True


def test_game_running_hides_the_console_window(monkeypatch):
    seen = {}

    def fake(*a, **k):
        seen.update(k)
        return subprocess.CompletedProcess(a, 0, stdout="", stderr="")

    monkeypatch.setattr(subprocess, "run", fake)
    paths.game_running()
    assert seen["creationflags"] & 0x08000000


def test_mutex_second_acquire_of_the_same_name_fails():
    name = f"SkyrimRunnerHelperTest-{uuid.uuid4().hex}"
    first = paths.acquire_single_instance(name)
    assert first is not None
    try:
        assert paths.acquire_single_instance(name) is None
    finally:
        paths.release(first)
    again = paths.acquire_single_instance(name)
    assert again is not None
    paths.release(again)


def test_the_real_mutex_name_is_exactly_what_the_plugin_opens():
    assert paths.MUTEX_NAME == "SkyrimRunnerHelper"


def test_logging_rotates_at_1mb_three_files_utf8(tmp_path):
    handler = paths.setup_logging(tmp_path)
    try:
        assert isinstance(handler, RotatingFileHandler)
        assert (handler.maxBytes, handler.backupCount, handler.encoding) == (1_000_000, 2, "utf-8")
        logging.getLogger("srhelper.x").warning("hello \u2713")
        handler.flush()
        assert "hello \u2713" in (tmp_path / "helper.log").read_text(encoding="utf-8")
    finally:
        paths.close_logging(handler)


def test_game_running_survives_undecodable_tasklist_output(monkeypatch):
    # tasklist writes in the OEM code page; bytes like 0x81 and 0x8d have no cp1252 meaning.
    raw = b"INFO: Es werden keine Tasks mit den angegebenen Kriterien ausgef\x81hrt \x8d.\r\n"

    def fake(*a, **k):
        text = raw.decode(k.get("encoding") or "cp1252", k.get("errors") or "strict")
        return subprocess.CompletedProcess(a, 0, stdout=text, stderr="")

    monkeypatch.setattr(subprocess, "run", fake)
    assert paths.game_running() is False          # a decode error used to count as "running"


def test_log_file_gets_other_libraries_warnings_but_not_their_info(tmp_path):
    handler = paths.setup_logging(tmp_path)
    old_root = logging.getLogger().level
    logging.getLogger().setLevel(logging.DEBUG)          # even when the root lets everything through
    try:
        logging.getLogger("bleak.backends.winrt.client").warning("bleak warning")
        logging.getLogger("bleak.backends.winrt.client").info("bleak info")
        logging.getLogger("asyncio").error("asyncio error")
        logging.getLogger("srhelper").info("helper info")
        logging.getLogger("srhelper.ftms").info("ftms info")
        logging.getLogger("srhelperx").info("not ours")
        handler.flush()
        text = (tmp_path / "helper.log").read_text(encoding="utf-8")
    finally:
        logging.getLogger().setLevel(old_root)
        paths.close_logging(handler)
    for line in ("bleak warning", "asyncio error", "helper info", "ftms info"):
        assert line in text
    assert "bleak info" not in text and "not ours" not in text
    assert text.count("helper info") == 1                # one handler, no duplicates
    assert handler not in logging.getLogger().handlers
    assert handler not in logging.getLogger("srhelper").handlers


def test_close_logging_accepts_no_handler():
    paths.close_logging(None)
