"""Folders, the single-instance mutex, the game check and logging setup (Windows plumbing)."""

import ctypes
import logging
import os
import subprocess
import uuid
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Optional

log = logging.getLogger("srhelper")

MUTEX_NAME = "SkyrimRunnerHelper"  # the game plugin opens exactly this name
ERROR_ALREADY_EXISTS = 183
CREATE_NO_WINDOW = 0x08000000
SESSION_MAX_AGE_DAYS = 30
FOLDERID_DOCUMENTS = "FDD39AD0-238F-46AF-ADB4-6C85480369C7"


def _known_documents() -> Path:
    """The Documents folder as Windows knows it (follows OneDrive redirection)."""
    class GUID(ctypes.Structure):
        _fields_ = [("Data1", ctypes.c_ulong), ("Data2", ctypes.c_ushort),
                    ("Data3", ctypes.c_ushort), ("Data4", ctypes.c_ubyte * 8)]

    guid = GUID.from_buffer_copy(uuid.UUID(FOLDERID_DOCUMENTS).bytes_le)
    out = ctypes.c_wchar_p()
    shell32, ole32 = ctypes.windll.shell32, ctypes.windll.ole32
    shell32.SHGetKnownFolderPath.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_void_p,
                                             ctypes.POINTER(ctypes.c_wchar_p)]
    shell32.SHGetKnownFolderPath.restype = ctypes.c_long
    ole32.CoTaskMemFree.argtypes = [ctypes.c_void_p]
    hr = shell32.SHGetKnownFolderPath(ctypes.byref(guid), 0, None, ctypes.byref(out))
    try:
        if hr != 0 or not out.value:
            raise OSError(f"SHGetKnownFolderPath failed: {hr}")
        return Path(out.value)
    finally:
        ole32.CoTaskMemFree(out)


def documents_dir() -> Path:
    try:
        return _known_documents()
    except Exception as e:
        log.warning("could not ask Windows for the Documents folder, using the profile: %s", e)
        return Path(os.environ.get("USERPROFILE", str(Path.home()))) / "Documents"


def default_tracker_dir() -> Path:
    return documents_dir() / "My Games" / "Skyrim VR" / "SKSE" / "SkyrimRunner"


def cleanup_sessions(sessions_dir, now: float, max_age_days: int = SESSION_MAX_AGE_DAYS) -> int:
    """Delete sessions/*.jsonl older than max_age_days by mtime. Returns how many went."""
    removed = 0
    try:
        files = list(Path(sessions_dir).glob("*.jsonl"))
    except OSError as e:
        log.warning("could not list session files: %s", e)
        return 0
    for f in files:
        try:
            if f.stat().st_mtime < now - max_age_days * 86400:
                f.unlink()
                removed += 1
        except OSError as e:
            log.warning("could not remove old session file %s: %s", f.name, e)
    return removed


def game_running() -> bool:
    """True if SkyrimVR.exe is running. A failed check counts as running."""
    try:
        out = subprocess.run(
            ["tasklist", "/FI", "IMAGENAME eq SkyrimVR.exe", "/NH"],
            capture_output=True, text=True, errors="replace", timeout=10,
            creationflags=CREATE_NO_WINDOW)
        if out.returncode != 0:
            return True
        return "skyrimvr.exe" in out.stdout.lower()
    except Exception as e:
        log.warning("tasklist check failed, assuming the game is running: %s", e)
        return True


def acquire_single_instance(name: str = MUTEX_NAME):
    """A handle to keep for the life of the process, or None if another helper holds the mutex."""
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateMutexW.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_wchar_p]
    kernel32.CreateMutexW.restype = ctypes.c_void_p
    kernel32.CloseHandle.argtypes = [ctypes.c_void_p]
    handle = kernel32.CreateMutexW(None, False, name)
    err = ctypes.get_last_error()
    if not handle:
        raise OSError(f"CreateMutexW failed: {err}")
    if err == ERROR_ALREADY_EXISTS:
        kernel32.CloseHandle(handle)
        return None
    return handle


def release(handle) -> None:
    ctypes.windll.kernel32.CloseHandle(ctypes.c_void_p(handle))


def _ours_or_warning(record: logging.LogRecord) -> bool:
    """srhelper's own records from INFO up; other libraries' (bleak, asyncio) from WARNING."""
    ours = record.name == "srhelper" or record.name.startswith("srhelper.")
    return ours or record.levelno >= logging.WARNING


def setup_logging(tracker_dir) -> RotatingFileHandler:
    """helper.log in tracker_dir, on the root logger so other libraries' warnings land too."""
    tracker_dir = Path(tracker_dir)
    tracker_dir.mkdir(parents=True, exist_ok=True)
    handler = RotatingFileHandler(tracker_dir / "helper.log", maxBytes=1_000_000, backupCount=2,
                                  encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
    handler.addFilter(_ours_or_warning)
    logging.getLogger("srhelper").setLevel(logging.INFO)
    logging.getLogger().addHandler(handler)
    return handler


def fallback_log_dir() -> Optional[Path]:
    base = os.environ.get("LOCALAPPDATA")
    return Path(base) / "SkyrimRunner" if base else None


def open_log(tracker_dir) -> Optional[RotatingFileHandler]:
    """helper.log in tracker_dir; if that fails (Controlled Folder Access, a locked file),
    %LOCALAPPDATA%/SkyrimRunner/helper.log; if that fails too, no log file at all."""
    try:
        return setup_logging(tracker_dir)
    except Exception as e:
        first = e
    fallback = fallback_log_dir()
    if fallback is not None:
        try:
            handler = setup_logging(fallback)
        except Exception:
            pass
        else:
            log.warning("could not open helper.log in %s (%s: %s), logging here instead",
                        tracker_dir, type(first).__name__, first)
            return handler
    return None


def close_logging(handler) -> None:
    if handler is None:
        return
    logging.getLogger().removeHandler(handler)
    handler.close()
