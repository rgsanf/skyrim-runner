"""status.json writer (plugin shows `text` as a notification when `seq` rises)."""

import json
import logging
import os
import time
from pathlib import Path

log = logging.getLogger("srhelper")

CONNECTED = "Skyrim Runner: treadmill connected"
RUN_STARTED = "Skyrim Runner: run started"
SAVED_PENDING = "Skyrim Runner: run saved, will post when online"
NOT_CONNECTED = "Skyrim Runner: treadmill not connected, not recording"
DISCONNECTED = "Skyrim Runner: treadmill disconnected"
NO_KEY = "Skyrim Runner: set the upload key in config.ini"
REJECTED = "Skyrim Runner: site rejected the run, see helper.log"


def run_saved(miles: float) -> str:
    return f"Skyrim Runner: run saved, {miles:.2f} mi"


class StatusWriter:
    MAX_TEXT = 80
    ATTEMPTS = 10
    DELAY = 0.1

    def __init__(self, dir):
        self.dir = Path(dir)
        self.path = self.dir / "status.json"
        self.seq = self._existing_seq()

    def _existing_seq(self) -> int:
        try:
            seq = json.loads(self.path.read_text(encoding="utf-8"))["seq"]
            return seq if isinstance(seq, int) and not isinstance(seq, bool) and seq >= 0 else 0
        except (OSError, ValueError, KeyError, TypeError):
            return 0

    def say(self, text: str) -> None:
        try:
            self._write(text[: self.MAX_TEXT])
        except Exception as e:  # never let a notification break recording
            log.warning("status write failed: %s", e)

    def _write(self, text: str) -> None:
        seq = self.seq + 1
        self.dir.mkdir(parents=True, exist_ok=True)
        tmp = self.dir / f"status.json.{os.getpid()}.tmp"
        tmp.write_text(json.dumps({"v": 1, "seq": seq, "text": text}, ensure_ascii=False),
                       encoding="utf-8")
        for attempt in range(self.ATTEMPTS):
            try:
                os.replace(tmp, self.path)
                self.seq = seq
                return
            except PermissionError as e:
                if attempt == self.ATTEMPTS - 1:
                    log.warning("status.json is locked, gave up on %r: %s", text, e)
                else:
                    time.sleep(self.DELAY)
        try:
            tmp.unlink()
        except OSError:
            pass
