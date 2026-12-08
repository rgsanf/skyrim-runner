"""Finished runs to the site: join with the game log, keep in the outbox, send, retry.

The upload key is never logged here. After a 401 the refused key isn't sent again: runs
wait in the outbox until the key in config.ini changes (formats section 4).
"""

import asyncio
import dataclasses
import hashlib
import json
import logging
import os
import re
from pathlib import Path
from typing import Callable, Optional

from .gamelog import GameSession, read_window
from .join import END_SLACK_S, build_upload
from .status import NO_KEY, REJECTED, SAVED_PENDING, run_saved

log = logging.getLogger("srhelper")

RETRY_EVERY_S = 300
REJECT_REASON = "site rejected the run (HTTP 400 or 413), see helper.log"
KEY_REFUSED = ("upload key refused (HTTP 401); runs stay in the outbox until the key in "
               "config.ini changes")

# Run ids are uuid4 strings from the helper's own generator (checkpoint recovery accepts only that
# shape too); anything else is refused here so an id can never name a path outside archive/.
_SAFE_ID = re.compile(r"[0-9A-Za-z_-]{1,64}")


def _key_hash(key: str) -> str:
    return hashlib.sha256(key.encode("utf-8", "surrogatepass")).hexdigest()


class Uploads:
    """The outbox side of the app. retry_now and retry_failed are shared with its exit rule."""

    def __init__(self, deps, keeper, log_error: Callable[[str, BaseException], None]):
        self.d = deps
        self._ckpt = keeper                     # checkpoint.Keeper: released once a run is safe
        self._log_error = log_error
        self._lock = asyncio.Lock()             # one outbox add/send at a time
        self._unsaved: list = []                # (id, payload) the outbox could not store
        self._no_key_said = False
        self._refused_key: Optional[str] = None  # sha256 of the key the site answered 401 to
        self._next_retry = deps.now()
        self.retry_now = False                  # try the outbox at the next step
        self.retry_failed = False               # a send failed since the game was last running

    def outbox_empty(self) -> bool:
        return not (self._unsaved or self.d.outbox.pending())

    def _preserve(self, name: str, data) -> bool:
        """Last resort: keep data in outbox/rejected so it can be recovered by hand."""
        try:
            d = Path(self.d.tracker_dir) / "outbox" / "rejected"
            d.mkdir(parents=True, exist_ok=True)
            (d / name).write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            return True
        except Exception as e:
            self._log_error("saving a run for manual recovery", e)
            return False

    def _archive(self, run_id: str, payload: dict) -> None:
        """Keep a permanent copy of the upload in archive/<run id>.json. Never raises: the
        archive must not cost a run."""
        try:
            if not _SAFE_ID.fullmatch(run_id):
                raise ValueError("run id is not a safe file name")
            d = Path(self.d.tracker_dir) / "archive"
            d.mkdir(parents=True, exist_ok=True)
            tmp = d / f"{run_id}.json.tmp"
            tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp, d / f"{run_id}.json")
        except Exception as e:
            self._log_error("archiving a run", e)

    def _settle_unstored(self, run_id: str, payload: dict, result: str) -> bool:
        """For a run the outbox couldn't store: True once it needs no more tries (sent, or
        refused and kept in rejected/). Its checkpoint goes only once the run is safe."""
        if result == "ok":
            self._ckpt.release(run_id)
        elif result == "rejected":
            if self._preserve(f"{run_id}.json", payload):
                self._ckpt.release(run_id)
        else:
            return False
        return True

    async def finish(self, run_id: str, run) -> None:
        """Join a finished run with the game log, store it and try to send it. Never raises."""
        try:
            try:
                # Past the last step too: a fight that starts right after it is uploaded.
                game = await self.d.run_blocking(read_window, self.d.sessions_dir,
                                                 run.started_at, run.ended_at + END_SLACK_S)
            except Exception as e:
                self._log_error("reading the game log for a run", e)
                game = GameSession()
            try:
                payload = build_upload(run, game, run_id, self.d.tz)
            except Exception as e:
                self._log_error("building the upload", e)
                try:
                    payload = build_upload(run, GameSession(), run_id, self.d.tz)
                except Exception as e2:
                    self._log_error("building the upload without a track", e2)
                    if self._preserve(f"{run_id}.finished-run.json", dataclasses.asdict(run)):
                        self._ckpt.release(run_id)
                    self.d.status.say(REJECTED)
                    return
            if payload is None:
                log.info("discarding a run with no distance or time (%.1f s)", run.duration_s)
                self._ckpt.release(run_id)
                return
            self._archive(run_id, payload)
            async with self._lock:
                added = True
                try:
                    self.d.outbox.add(run_id, payload)
                    self._ckpt.release(run_id)      # safe in the outbox
                except Exception as e:
                    added = False
                    self._log_error("saving a run to the outbox", e)
                result = await self._upload(run_id, payload, at_run_end=True)
                if result not in ("ok", "rejected"):
                    self.retry_failed = True        # counts for the exit rule, like a retry pass
                if not added and not self._settle_unstored(run_id, payload, result):
                    self._unsaved.append((run_id, payload))
        except Exception as e:
            self._log_error("finishing a run", e)

    async def _upload(self, run_id: str, payload: dict, *, at_run_end: bool) -> str:
        """Try one outbox item. Returns "ok", "retry", "rejected", "unauthorized" or "nokey".
        A key the site refused (401) is not sent again: "unauthorized" without a send."""
        cfg = self.d.load_config()
        say = self.d.status.say
        if not cfg.upload_key:
            if at_run_end:
                say(SAVED_PENDING if self._no_key_said else NO_KEY)
                self._no_key_said = True
            return "nokey"
        key_hash = _key_hash(cfg.upload_key)
        if key_hash == self._refused_key:
            if at_run_end:
                say(SAVED_PENDING)
            return "unauthorized"
        result = await self.d.run_blocking(self.d.send, cfg.url, cfg.upload_key, run_id, payload)
        if result == "ok":
            self.d.outbox.sent(run_id)
            if at_run_end:
                say(run_saved(payload["distanceMi"]))
        elif result == "rejected":
            self.d.outbox.rejected(run_id, REJECT_REASON)
            say(REJECTED)
        elif result == "unauthorized":
            self._refused_key = key_hash
            log.warning(KEY_REFUSED)
            say(REJECTED)
        elif at_run_end:
            say(SAVED_PENDING)
        return result

    async def retry_step(self) -> None:
        """At startup, every 5 min and when asked: try every pending run once."""
        now = self.d.now()
        if now < self._next_retry and not self.retry_now:
            return
        self.retry_now = False
        self._next_retry = now + RETRY_EVERY_S
        async with self._lock:
            todo = self._retry_list()
        for run_id, payload, memory_only in todo:   # every item, every pass
            async with self._lock:                  # a run ending meanwhile waits one send at most
                try:
                    result = await self._upload(run_id, payload, at_run_end=False)
                except Exception as e:
                    self.retry_failed = True
                    self._log_error("sending a pending run", e)
                    continue
            if memory_only and self._settle_unstored(run_id, payload, result):
                self._unsaved = [x for x in self._unsaved if x[0] != run_id]
            if result not in ("ok", "rejected"):
                self.retry_failed = True

    def _retry_list(self) -> list:
        """(id, payload, only_in_memory) for this pass: runs the outbox couldn't store are
        stored first if possible, then everything in the outbox, oldest first."""
        todo = []
        for item in list(self._unsaved):
            try:
                self.d.outbox.add(*item)
                self._unsaved.remove(item)
                self._ckpt.release(item[0])
            except Exception as e:
                self.retry_failed = True
                self._log_error("saving a run to the outbox", e)
                todo.append((*item, True))
        return todo + [(i, p, False) for i, p in self.d.outbox.pending()]
