"""Runs not yet accepted by the site: outbox/<id>.json. Only sent() deletes."""

import json
import logging
import os
import shutil
from pathlib import Path

log = logging.getLogger("srhelper")


class Outbox:
    def __init__(self, dir):
        self.dir = Path(dir) / "outbox"
        self.rejected_dir = self.dir / "rejected"

    def _path(self, id):
        return self.dir / f"{id}.json"

    def add(self, id, payload) -> None:
        self.dir.mkdir(parents=True, exist_ok=True)
        tmp = self.dir / f"{id}.json.tmp"
        tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, self._path(id))

    def pending(self):
        if not self.dir.is_dir():
            return []
        files = []
        for p in self.dir.glob("*.json"):
            try:
                files.append((p.stat().st_mtime, p.name, p))
            except OSError:
                pass
        out = []
        for _, _, p in sorted(files):
            try:
                payload = json.loads(p.read_text(encoding="utf-8"))
            except (OSError, ValueError) as e:
                log.warning("outbox file %s unreadable: %s", p.name, e)
                try:
                    self.rejected(p.stem, "unreadable")
                except OSError as e2:
                    log.warning("could not move %s to outbox/rejected, skipping it: %s", p.name, e2)
                continue
            out.append((p.stem, payload))
        return out

    def sent(self, id) -> None:
        try:
            self._path(id).unlink()
        except FileNotFoundError:
            pass

    def rejected(self, id, reason: str) -> None:
        self.rejected_dir.mkdir(parents=True, exist_ok=True)
        src = self._path(id)
        if src.exists():
            shutil.move(str(src), str(self.rejected_dir / f"{id}.json"))
        (self.rejected_dir / f"{id}.reason.txt").write_text(reason + "\n", encoding="utf-8")
