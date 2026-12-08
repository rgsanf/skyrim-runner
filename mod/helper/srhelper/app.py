"""The helper's main loop: wires the treadmill, belt, game log, outbox and status together.

Everything with a side effect comes in through Deps so tests can fake it. The upload key is
never logged here.
"""

import argparse
import asyncio
import dataclasses
import hashlib
import json
import logging
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Awaitable, Callable, Optional

from . import checkpoint, paths
from .belt import BeltTracker, Paused, RunEnded, RunStarted
from .config import Config, load_config
from .ftms import TreadmillLink
from .gamelog import GameSession, SessionFollower, read_window
from .join import END_SLACK_S, build_upload
from .outbox import Outbox
from .status import (
    CONNECTED, DISCONNECTED, NO_KEY, NOT_CONNECTED, REJECTED, RUN_STARTED, SAVED_PENDING,
    StatusWriter, run_saved,
)
from .upload import send

log = logging.getLogger("srhelper")

FIND_TIMEOUT_S = 10
RECONNECT_S = 10
RETRY_EVERY_S = 300
GAME_CHECK_S = 30
EXIT_AFTER_S = 60
NOT_CONNECTED_AFTER_S = 120
NOT_CONNECTED_EVERY_S = 600
DISCONNECT_GRACE_S = 10
FRESH_READING_S = 3
CONSOLE_OFF_END_S = 60          # link down this long after the belt stopped: the run is over
SAME_ERROR_EVERY_S = 600
REJECT_REASON = "site rejected the run (HTTP 400 or 413), see helper.log"
KEY_REFUSED = ("upload key refused (HTTP 401); runs stay in the outbox until the key in "
               "config.ini changes")


async def _to_thread(fn, *args):
    return await asyncio.to_thread(fn, *args)


def _key_hash(key: str) -> str:
    return hashlib.sha256(key.encode("utf-8", "surrogatepass")).hexdigest()


@dataclass
class Deps:
    tracker_dir: Path
    now: Callable[[], float]
    sleep: Callable[[float], Awaitable[None]]
    link: Any                                   # find(prefix, timeout) / run(device, ...)
    follower: Any                               # SessionFollower-like
    outbox: Any
    send: Callable[..., str]                    # blocking: send(url, key, id, payload)
    status: Any                                 # say(text)
    game_running: Callable[[], bool]            # blocking
    load_config: Callable[[], Config]
    pause_end_s: float = 300
    run_blocking: Callable[..., Awaitable[Any]] = _to_thread
    tz: Any = None
    new_id: Callable[[], str] = lambda: str(uuid.uuid4())

    @property
    def sessions_dir(self) -> Path:
        return Path(self.tracker_dir) / "sessions"


class App:
    def __init__(self, deps: Deps):
        self.d = deps
        self.tracker = BeltTracker(deps.pause_end_s)
        self.launch = deps.now()
        self.connected = False
        self.open_runs = 0                      # started and not yet through _finish_run
        self._open_id: Optional[str] = None     # upload id of the open run, picked at its start
        self._ended: list = []                  # (id, FinishedRun) waiting for upload
        self._ckpt = checkpoint.Keeper(deps.tracker_dir, self._log_error)
        self._lock = asyncio.Lock()             # one outbox add/send at a time
        self._errors: dict = {}
        # belt / link
        self._last_reading_at: Optional[float] = None
        self._last_moving = False
        self._drop_at: Optional[float] = None
        self._off_at: Optional[float] = None    # link dropped with the belt already stopped
        self._last_disconnect = self.launch
        self._last_not_connected = float("-inf")
        # uploads
        self._no_key_said = False
        self._refused_key: Optional[str] = None  # sha256 of the key the site answered 401 to
        self._next_retry = self.launch
        self._retry_now = False
        self._retry_failed = False
        self._unsaved: list = []                # (id, payload) the outbox could not store
        # exit
        self._game_running = True
        self._next_game_check = self.launch
        self._exit_since: Optional[float] = None

    # ----- plumbing -----

    def _log_error(self, where: str, exc: BaseException) -> None:
        key = (where, type(exc).__name__, str(exc))
        now = self.d.now()
        last = self._errors.get(key)
        if last is not None and now - last < SAME_ERROR_EVERY_S:
            return
        if len(self._errors) > 200:
            self._errors.clear()
        self._errors[key] = now
        log.error("%s failed: %s: %s", where, type(exc).__name__, exc, exc_info=exc)

    async def _forever(self, where: str, step, period: float = 1.0) -> None:
        while True:
            try:
                if await step():
                    return
            except Exception as e:
                self._log_error(where, e)
            await self.d.sleep(period)

    # ----- run -----

    def _loop_exception(self, loop, context) -> None:
        """asyncio's own error reports (a callback or task that raised) go to helper.log."""
        exc = context.get("exception")
        msg = str(context.get("message") or "error")
        if isinstance(exc, BaseException):
            self._log_error(f"asyncio ({msg})", exc)
        else:
            log.error("asyncio: %s", msg)

    def _recover_checkpoint(self) -> None:
        """Finish a run the last launch left open (e.g. the PC was shut down inside the
        5 minutes): it goes through the same path as any run end, with its own upload id."""
        now = self.d.now()
        saved = self._ckpt.recover(now, self.d.new_id)
        if saved is None:
            return
        if saved.fresh(now):    # the console workout may still be going: don't count it twice
            self.tracker = BeltTracker(self.d.pause_end_s, baseline=saved.counters)
        log.info("finishing a run left open by the last launch (%.2f mi)", saved.run.distance_mi)
        self.open_runs += 1
        self._run_ended(saved.id, saved.run)

    async def run(self) -> int:
        asyncio.get_running_loop().set_exception_handler(self._loop_exception)
        self._recover_checkpoint()
        belt = asyncio.create_task(self._forever("belt loop", self._belt_step))
        retry = asyncio.create_task(self._forever("outbox retry", self._retry_step))
        treadmill = asyncio.create_task(self._treadmill_loop())
        exit_task = asyncio.create_task(self._forever("exit check", self._exit_step))
        try:
            await exit_task
        finally:
            others = (belt, retry, treadmill, exit_task)
            for t in others:
                t.cancel()
            await asyncio.gather(*others, return_exceptions=True)
        return 0

    # ----- treadmill -----

    async def _treadmill_loop(self) -> None:
        while True:
            try:
                started = self.d.now()
                device = await self.d.link.find(self.d.load_config().name_prefix, FIND_TIMEOUT_S)
                if device is None:
                    await self.d.sleep(max(0.0, RECONNECT_S - (self.d.now() - started)))
                    continue
                await self.d.link.run(device, self._on_reading, self._link_down,
                                      on_connected=self._link_up)
                self._link_down()
            except Exception as e:
                self._log_error("treadmill", e)
                try:
                    self._link_down()
                except Exception as e2:
                    self._log_error("treadmill disconnect", e2)
                await self.d.sleep(RECONNECT_S)

    def _link_up(self) -> None:
        self.connected = True
        self._drop_at = None
        self._off_at = None
        self.d.status.say(CONNECTED)

    def _link_down(self) -> None:
        if not self.connected:
            return
        self.connected = False
        now = self.d.now()
        self._last_disconnect = now
        self._handle(self.tracker.disconnected(now))
        if (self._last_moving and self._last_reading_at is not None
                and now - self._last_reading_at < FRESH_READING_S):
            self._drop_at = now                 # moving at the drop: a lost link
        elif self.tracker.run_open:
            self._off_at = now                  # already stopped: likely the console going off

    def _on_reading(self, r) -> None:
        try:
            self._last_reading_at = self.d.now()
            if r.speed_kmh is not None:
                self._last_moving = r.speed_kmh > 0
            self._handle(self.tracker.feed(r))
        except Exception as e:
            self._log_error("treadmill reading", e)

    def _handle(self, events) -> None:
        for e in events:
            if isinstance(e, RunStarted):
                self.open_runs += 1
                self._open_id = self.d.new_id()
                self.d.status.say(RUN_STARTED)
            elif isinstance(e, RunEnded):
                self._run_ended(self._open_id or self.d.new_id(), e.run)
                self._open_id = None
            elif isinstance(e, Paused):
                self._ckpt.due = True
        if self._ckpt.due:                      # after all events: the tracker's state is final
            self._ckpt.save(self._open_id, self.tracker, self.d.now())

    def _run_ended(self, run_id: str, run) -> None:
        self._ended.append((run_id, run))
        self._ckpt.ended(run_id)

    def _end_now(self, now: float, why: str) -> None:
        events = self.tracker.end_now(now)
        if any(isinstance(e, RunEnded) for e in events):
            log.info("ending the run now: %s", why)
        self._handle(events)

    # ----- belt loop (once a second) -----

    async def _belt_step(self) -> None:
        now = self.d.now()
        session = None
        try:
            session = self.d.follower.poll()
        except Exception as e:
            self._log_error("reading the game log", e)
        in_combat = self._in_combat(now)
        self._handle(self.tracker.tick(now, in_combat))
        if self._game_exited_during_run(session):
            self._end_now(now, "the game exited cleanly with the belt stopped")
        self._check_console_off(now, in_combat)
        while self._ended:
            await self._finish_run(*self._ended.pop(0))
        self._ckpt.step(self._open_id, self.tracker, self.d.now())
        if (self._drop_at is not None and not self.connected
                and now - self._drop_at >= DISCONNECT_GRACE_S):
            self._drop_at = None
            self.d.status.say(DISCONNECTED)
        self._check_not_connected(now)

    def _game_exited_during_run(self, session) -> bool:
        """The newest session file has the game's `end` line (a clean exit, not a crash),
        written after the open run began. An older session's end line doesn't count."""
        start = self.tracker.run_started_at
        end_t = getattr(session, "end_t", None)
        return (start is not None and bool(getattr(session, "ended", False))
                and end_t is not None and end_t >= start)

    def _check_console_off(self, now: float, in_combat: bool) -> None:
        """The link dropped with the belt already stopped and stayed down 60 s with no
        fight: the console was switched off, so the run is over."""
        if self._off_at is None:
            return
        if self.connected or in_combat:
            self._off_at = None                 # back, or fighting: the 5-minute rule applies
        elif now - self._off_at >= CONSOLE_OFF_END_S:
            self._off_at = None
            self._end_now(now, "the treadmill has been off for 60 s since the belt stopped")

    def _in_combat(self, now: float) -> bool:
        try:
            return bool(self.d.follower.in_combat(now))
        except Exception as e:
            self._log_error("combat check", e)
            return False

    def _check_not_connected(self, now: float) -> None:
        if self.connected or now - self._last_not_connected < NOT_CONNECTED_EVERY_S:
            return
        since = max(self.launch, self._last_disconnect, self._last_not_connected)
        if self.d.follower.on_foot_moving_s(since) >= NOT_CONNECTED_AFTER_S:
            self._last_not_connected = now
            self.d.status.say(NOT_CONNECTED)

    # ----- uploads -----

    def _rejected_dir(self) -> Path:
        return Path(self.d.tracker_dir) / "outbox" / "rejected"

    def _preserve(self, name: str, data) -> bool:
        """Last resort: keep data in outbox/rejected so it can be recovered by hand."""
        try:
            d = self._rejected_dir()
            d.mkdir(parents=True, exist_ok=True)
            (d / name).write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            return True
        except Exception as e:
            self._log_error("saving a run for manual recovery", e)
            return False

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

    async def _finish_run(self, run_id: str, run) -> None:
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
                    self._retry_failed = True       # counts for the exit rule, like a retry pass
                if not added and not self._settle_unstored(run_id, payload, result):
                    self._unsaved.append((run_id, payload))
        except Exception as e:
            self._log_error("finishing a run", e)
        finally:
            self._ckpt.finished(run_id)
            self.open_runs -= 1

    async def _upload(self, run_id: str, payload: dict, *, at_run_end: bool) -> str:
        """Try one outbox item. Returns "ok", "retry", "rejected", "unauthorized" or "nokey".

        After a 401 the refused key is not sent again: runs wait in the outbox until the key
        in config.ini changes ("unauthorized" without a send)."""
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

    async def _retry_step(self) -> None:
        now = self.d.now()
        if now < self._next_retry and not self._retry_now:
            return
        self._retry_now = False
        self._next_retry = now + RETRY_EVERY_S
        async with self._lock:
            todo = self._retry_list()
        for run_id, payload, memory_only in todo:   # every item, every pass
            async with self._lock:                  # a run ending meanwhile waits one send at most
                try:
                    result = await self._upload(run_id, payload, at_run_end=False)
                except Exception as e:
                    self._retry_failed = True
                    self._log_error("sending a pending run", e)
                    continue
            if memory_only and self._settle_unstored(run_id, payload, result):
                self._unsaved = [x for x in self._unsaved if x[0] != run_id]
            if result not in ("ok", "rejected"):
                self._retry_failed = True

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
                self._retry_failed = True
                self._log_error("saving a run to the outbox", e)
                todo.append((*item, True))
        return todo + [(i, p, False) for i, p in self.d.outbox.pending()]

    # ----- exit -----

    async def _check_game(self) -> None:
        try:
            running = bool(await self.d.run_blocking(self.d.game_running))
        except Exception as e:
            self._log_error("game check", e)
            running = True
        if running:
            self._retry_failed = False
        elif self._game_running:
            self._retry_now = True              # game just closed: try the outbox right away
        self._game_running = running

    def _outbox_empty(self) -> bool:
        return not (self._unsaved or self.d.outbox.pending())

    def _exit_ready(self) -> bool:
        return (not self._game_running and self.open_runs == 0 and not self._ended
                and (self._retry_failed or self._outbox_empty()))

    async def _exit_step(self) -> bool:
        now = self.d.now()
        fresh = now >= self._next_game_check
        if fresh:
            self._next_game_check = now + GAME_CHECK_S
            await self._check_game()
        if not self._exit_ready():
            self._exit_since = None
            return False
        if self._exit_since is None:
            self._exit_since = now
        if now - self._exit_since < EXIT_AFTER_S:
            return False
        if not fresh:
            # The last periodic check can be ~30 s old: a game relaunched since then would
            # find this helper's mutex and launch nothing. Look again right before leaving.
            await self._check_game()
            self._next_game_check = self.d.now() + GAME_CHECK_S
            if not self._exit_ready():
                self._exit_since = None
                return False
        log.info("exiting: game closed, no open run, outbox %s",
                 "empty" if self._outbox_empty() else "retry failed")
        return True


async def run_app(deps: Deps) -> int:
    return await App(deps).run()


def real_deps(tracker_dir: Path, pause_end_s: float) -> Deps:
    return Deps(
        tracker_dir=tracker_dir,
        now=time.time,
        sleep=asyncio.sleep,
        link=TreadmillLink,
        follower=SessionFollower(tracker_dir / "sessions"),
        outbox=Outbox(tracker_dir),
        send=send,
        status=StatusWriter(tracker_dir),
        game_running=paths.game_running,
        load_config=lambda: load_config(tracker_dir),
        pause_end_s=pause_end_s,
    )


def parse_args(argv=None):
    p = argparse.ArgumentParser(prog="SkyrimRunnerHelper")
    p.add_argument("--test-pause-end", type=float, default=300, metavar="SECONDS",
                   help="override the 300 s run-end rule (live tests only)")
    p.add_argument("--dir", default=None, metavar="PATH", help="override the tracker folder")
    p.add_argument("--selftest", action="store_true",
                   help="packaging check: no mutex, files or Bluetooth; exit code 0 is ok")
    return p.parse_args(argv)


def main(argv=None, *, acquire_mutex: Callable[[], Any] = paths.acquire_single_instance) -> int:
    """Exit code 0 or 1. Nothing raises out of here except argparse's SystemExit."""
    args = parse_args(argv)
    if args.selftest:
        from . import selftest
        return selftest.main()
    mutex = handler = None
    try:
        tracker_dir = Path(args.dir) if args.dir else paths.default_tracker_dir()
        try:
            mutex = acquire_mutex()             # held until this function returns
        except Exception:
            handler = paths.open_log(tracker_dir)
            log.exception("could not check for another helper, exiting")
            return 1
        if mutex is None:
            return 0                            # another helper is running: touch nothing
        handler = paths.open_log(tracker_dir)   # falls back to LOCALAPPDATA, then to no file
        log.info("helper starting")
        paths.cleanup_sessions(tracker_dir / "sessions", time.time())
        return asyncio.run(run_app(real_deps(tracker_dir, args.test_pause_end)))
    except Exception:
        log.exception("helper crashed")
        return 1
    finally:
        del mutex
        paths.close_logging(handler)
