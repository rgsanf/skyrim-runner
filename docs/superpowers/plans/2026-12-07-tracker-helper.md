# Run tracker, part 2: PC helper (treadmill, join, upload). Implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A background program, `SkyrimRunnerHelper.exe`, that does the whole run-recording job:
- reads the treadmill over Bluetooth, read-only;
- decides when a run starts and ends;
- joins the run with the game's session file;
- uploads it to the site;
- tells the game what's happening through the status file.

**Architecture:**
- **Pure Python modules** hold all the logic: FTMS parsing, the belt state machine, the session-file reader, joining, and the outbox. They are tested with pytest against real recorded treadmill data and synthetic game files.
- **A thin asyncio app** wires them to `bleak` (Bluetooth), the filesystem and HTTP.
- **Packaging:** PyInstaller builds a single windowless exe.

**Tech Stack:** Python 3.13, bleak 3.x (WinRT backend), pytest, PyInstaller. The standard library covers HTTP (`urllib`), config (`configparser`) and the single-instance mutex (`ctypes`).

**Spec:** `docs/superpowers/specs/2026-12-07-in-game-run-tracker-design.md`. **Formats:** `docs/superpowers/plans/2026-12-07-tracker-formats.md` (binding for §1–§4). **Needs:** the site plan's upload endpoint (part 1) for live uploads. Tests use a local stub server.

## Global Constraints

- **Read-only treadmill.**
  - Never call `write_gatt_char` or `write_gatt_descriptor`, and never reference 0x2AD9 (control point). Only `start_notify`, `read_gatt_char` and scanning are allowed.
  - A test enforces this (Task 1).
  - Any new Bluetooth operation needs Ryan told first.
- Code lives in `mod/helper/` with package `srhelper`.
- Dev venv: `mod/helper/.venv`, git-ignored. Dependencies are pinned in `mod/helper/requirements.txt` (bleak) and `requirements-dev.txt` (pytest, pyinstaller).
- Run tests with `mod/helper/.venv/Scripts/python -I -m pytest mod/helper/tests -q`.
- Work on `main`. No commits or pushes unless Ryan asks.
- Never crash silently. Every exception at the top level is logged to `helper.log` and the loop continues. One bad session file or upload never stops recording.
- Status messages use the exact copy in formats §2.

## Review Focus

1. **The belt stops for 4 minutes, then restarts** (a water break): one run with a pause, not two runs. A 6-minute stop gives two runs, unless the player was in combat during that stop (Task 4 tests).
2. **The connection drops mid-run and returns 90 s later.** Distance and time are taken from the treadmill's counters, with no gap and no double counting. If the treadmill's counters reset while disconnected, keep the pre-drop total and add the new counts (Task 4 tests, from the Task 3 recordings).
3. **A game crash** leaves no `end` line and a cut-off last line. The run still joins with all the samples it has (Task 5 tests).
4. **The site is down or the key is wrong:**
   - the run waits in the outbox and retries on the next loop and the next launch;
   - a 400/401/413 moves it to `rejected/` with a headset message;
   - it is never deleted unconfirmed (Task 7 tests).
5. **Fast travel during a run:** the line splits at the load, and the in-game distance doesn't include the jump (Task 6 tests).

---

### Task 1: Scaffold and the read-only guard

**Files:**
- Create: `mod/helper/srhelper/__init__.py`, `mod/helper/tests/test_read_only.py`, `mod/helper/requirements.txt`, `mod/helper/requirements-dev.txt`, `mod/helper/pytest.ini`
- Modify: `.gitignore` (`mod/helper/.venv/`, `mod/helper/build/`, `mod/helper/dist/`)

- [ ] **Step 1: Create the venv and install the dev requirements.** Pin bleak to the version verified on 2026-12-07 (3.1.0).
- [ ] **Step 2: Write `test_read_only.py`.** It scans every `.py` file under `srhelper/` and `tools/`, case-insensitively. It fails if it finds `write_gatt_char`, `write_gatt_descriptor`, `2ad9` or `control_point` outside comments. It also has `test_guard_catches_a_write`, which runs the scanner on a temp file containing `client.write_gatt_char(...)` and expects a hit.
- [ ] **Step 3: Run** pytest. Expected: `test_guard_catches_a_write` passes and the package scan passes (nothing to scan yet). Any failure here is in the scanner itself.

### Task 2: FTMS parsing and the read-only link

**Files:**
- Create: `srhelper/ftms.py`, `tests/test_ftms.py`, `tools/record_ftms.py`

**Interfaces:**
- Produces:
  - `@dataclass TreadmillReading(t: float, speed_kmh: float | None, incline_pct: float | None, distance_m: int | None, elapsed_s: int | None, kcal: int | None, hr: int | None)`.
  - `parse_treadmill_data(t: float, data: bytes) -> TreadmillReading` (FTMS 0x2ACD flags, per the bit layout verified on 2026-12-07).
  - `class TreadmillLink`: `async find(name_prefix: str, timeout: float) -> BLEDevice | None`; `async run(device, on_reading: Callable[[TreadmillReading], None], on_disconnect: Callable[[], None])`. It subscribes to 0x2ACD only.
  - `tools/record_ftms.py --seconds N --out file.jsonl` writes `{"t": epoch_s, "hex": "..."}` per notification, read-only.

- [ ] **Step 1: Write failing tests from the real bytes captured on 2026-12-07:**
  - `ee 04 50 00 64 00 0a 00 00 00 00 00 00 78 00 01 00 3c 00 01 41 00` gives speed 0.8, distance 10, incline 0.0, kcal 1, elapsed 65.
  - `48 04 50 00 00 00 01 00 01 42 00` gives speed 0.8, incline 0.0, distance None, elapsed 66.
  - `48 00 50 00 00 00 00 00 00` gives speed 0.8, elapsed None.
  - A message with flag bit 0 set (More Data) has `speed_kmh` None.
  - A message cut short raises `ValueError`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The guard test must stay green.
- [ ] **Step 4: Run.** Expected: PASS.

### Task 3: Record real treadmill sessions (needs Ryan, about 15 minutes)

**Files:**
- Create: `mod/helper/tests/fixtures/ftms-*.jsonl`, `mod/helper/tests/fixtures/README.md`

- [ ] **Step 1: Ask Ryan** (AskUserQuestion) to walk this script while `record_ftms.py --seconds 900` runs:
  1. Start the belt and walk 2 min at 3 mph, 0%.
  2. Raise to 5 mph for 1 min.
  3. Raise the incline to 5% for 1 min.
  4. Pause the belt 30 s, then resume for 1 min.
  5. Press stop, wait 30 s, start again for 1 min.
  6. Press stop and leave the console alone until it sleeps or the recording ends.
- [ ] **Step 2: In a second recording**, start recording with the console asleep, then wake it and start the belt. This captures reconnecting.
- [ ] **Step 3: Write `fixtures/README.md`** with what was observed:
  - what speed is reported when paused and when stopped (0? no messages?);
  - whether the distance and elapsed counters reset after stop, or after pause;
  - how long until the console sleeps and Bluetooth drops;
  - how incline changes appear.
  These observations become `Ruling:` lines that Task 4's rules cite.

### Task 4: Belt state machine (run boundaries and totals)

**Files:**
- Create: `srhelper/belt.py`, `tests/test_belt.py`

**Interfaces:**
- Produces:
  - `class BeltTracker(pause_end_s: float = 300)` with methods:
    - `feed(r: TreadmillReading) -> list[BeltEvent]`;
    - `disconnected(t: float) -> list[BeltEvent]`;
    - `tick(t: float, in_combat: bool) -> list[BeltEvent]`.
  - `BeltEvent` is one of `RunStarted(t)`, `Paused(t)`, `Resumed(t)` or `RunEnded(run: FinishedRun)`.
  - `FinishedRun`:
    - `started_at`, `ended_at` (epoch s), `duration_s` (moving time), `distance_mi`, `incline_avg`, `climb_ft`, `calories`, `avg_hr`;
    - `samples: list[tuple[t, speed_mph, incline_pct]]`, the per-second moving and paused series;
    - `combat_extended: bool`.
- Rules:
  - The belt is moving when `speed_kmh > 0` and readings keep arriving. Adjust per the Task 3 rulings.
  - A run starts on the first moving reading.
  - It pauses when the belt isn't moving or readings stop for more than 3 s.
  - It ends when it has been paused for `pause_end_s` and `tick` reports no combat at any point in the last `pause_end_s`. Combat restarts the 300 s countdown from the moment combat ends.
  - Distance and time come from counter deltas. A counter reset adds onto the previous total. With no counter, integrate the speed.
  - `climb_ft = Σ Δdistance_ft × incline/100`.

- [ ] **Step 1: Write failing tests**, using the recorded fixtures plus synthetic sequences:
  - `one run with a short pause` (fixture steps 1–4);
  - `stop then restart within 5 min is one run` (step 5);
  - `six minutes stopped ends the run`;
  - `combat keeps the run open` (6 min stopped while `tick(in_combat=True)`, then 5 min after combat ends gives the end);
  - `reconnect continues from counters`;
  - `counter reset adds rather than subtracts`;
  - `totals match the treadmill`: the fixture's final distance counter equals `distance_mi` within 0.01 mi.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.

### Task 5: Game session reader

**Files:**
- Create: `srhelper/gamelog.py`, `tests/test_gamelog.py`

**Interfaces:**
- Produces:
  - `@dataclass GameSession(samples: list[Sample], kills: list[float], hits: list[float], loads: list[float], ended: bool)`.
  - `Sample(t: float, ws: int, x: int, y: int, z: int, f: int)`, with `t` in epoch seconds.
  - `read_session(path) -> GameSession`.
  - `class SessionFollower(dir)`: `poll() -> GameSession` for the newest file, read incrementally; `in_combat(t) -> bool`; `on_foot_moving_s(since: float) -> float` (seconds of unpaused samples, in any worldspace or interior, whose position changes).
- Constants: `PAUSED=1, LOADING=2, MOUNTED=4, SITTING=8, DEAD=16, COMBAT=32`, and `ON_MAP_WS` = the set in formats §1.

- [ ] **Step 1: Write failing tests** (synthetic files written in `tmp_path`):
  - `reads all line kinds`;
  - `skips a cut-off last line`;
  - `follower picks the newest file and reads only new lines`;
  - `in_combat is true between COMBAT samples`;
  - `on-foot moving time ignores paused and mounted samples`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.

### Task 6: Join a run with the game, producing TrackedRunUpload

**Files:**
- Create: `srhelper/join.py`, `tests/test_join.py`

**Interfaces:**
- Consumes: `FinishedRun`, `GameSession`.
- Produces: `build_upload(run: FinishedRun, game: GameSession, run_id: str, tz) -> dict`, exactly formats §4.
  - **Track:** samples in `[started_at, ended_at]` with `ws in ON_MAP_WS` and no PAUSED/LOADING/MOUNTED/SITTING/DEAD flag. A new piece starts:
    - after a `load` event;
    - when two samples are more than 5 s apart;
    - after an excluded stretch;
    - on a jump of more than 2,000 units between consecutive samples.
  - **Fights:** COMBAT-flagged stretches within the run, with gaps under 5 s merged. A fight shorter than 5 s with no hits and no kills is dropped. Kills and hits are counted between start and end. The position is the first sample of the fight; `onMap` is whether that sample is drawable.
  - **Series:** every 5 s from `started_at`, speed in mph and incline (0 while paused).

- [ ] **Step 1: Write failing tests:**
  - `track splits at load and at a teleport jump`;
  - `interior stretch splits the line but time still counts`;
  - `fights are merged, counted and blips dropped`;
  - `series has one value per 5 s and equal lengths`;
  - `samples outside the run window are ignored`;
  - `payload has exactly the keys of fixtures/tracked-run.sample.json`;
  - `empty game session gives track [] and fights []`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.

### Task 7: Config, status, outbox and upload

**Files:**
- Create: `srhelper/config.py`, `srhelper/status.py`, `srhelper/outbox.py`, `srhelper/upload.py`, and their tests

**Interfaces:**
- Produces:
  - `load_config(dir) -> Config(url, upload_key, name_prefix)`, which creates the default file from formats §3.
  - `StatusWriter(dir).say(text)`, which writes atomically and increments `seq`.
  - `Outbox(dir)` with `add(id, payload)`, `pending() -> list[(id, payload)]`, `sent(id)` and `rejected(id, reason)`.
  - `send(url, key, id, payload) -> "ok" | "retry" | "rejected"` via `urllib.request`:
    - 200 gives ok;
    - 400, 401 and 413 give rejected;
    - 500, 503, timeouts and network errors give retry;
    - the timeout is 20 s.

- [ ] **Step 1: Write failing tests**, using a `http.server` stub on localhost in a thread:
  - `creates default config`;
  - `status seq increases and file is valid JSON after each write`;
  - `ok removes from outbox`;
  - `503 keeps it pending`;
  - `401 moves to rejected`;
  - `network error keeps it pending`;
  - `bearer header sent`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.

### Task 8: The app loop

**Files:**
- Create: `srhelper/app.py`, `srhelper/__main__.py`, `tests/test_app.py`

**Interfaces:**
- Consumes everything above.
- Produces: `async run_app(deps: Deps)`, where `Deps` bundles the clock, the treadmill link (fakeable), the session follower, the outbox, the sender, the status writer and `game_running() -> bool`. `main()` builds the real dependencies and parses CLI flags:
  - `--selftest` (Task 9);
  - `--test-pause-end SECONDS`, which overrides the 300 s end rule for live tests only;
  - `--dir PATH`, which overrides `TRACKER_DIR` for tests.
- Behaviour:
  - **Single instance:** a named mutex `SkyrimRunnerHelper`. A second launch exits 0.
  - **Treadmill loop:** finds and connects to the treadmill, reconnecting every 10 s when it's missing.
  - **Belt loop:** feeds the belt tracker every second and ticks it with `in_combat`.
  - **Status messages:**
    - "treadmill connected" on connect;
    - "run started" on `RunStarted`;
    - "treadmill not connected, not recording" when `on_foot_moving_s ≥ 120` with no connection, at most once per 10 minutes;
    - "treadmill disconnected" after 10 s without connection mid-run.
  - **On `RunEnded`:** `build_upload` → outbox → send, followed by the matching status message.
  - **Outbox:** pending runs are retried every 5 min and at startup.
  - **No upload key:** say so once per launch and keep runs in the outbox.
  - **Exit:** when the game isn't running (`tasklist` check every 30 s), no run is open, and the outbox is empty or has had a failed retry since the game closed. Exit 60 s after that.
  - **Housekeeping:** session files older than 30 days are deleted at startup.

- [ ] **Step 1: Write failing tests** with fakes (a fake clock, and a fake treadmill replaying a fixture):
  - `full run is uploaded once`;
  - `not-connected warning after two minutes on foot`;
  - `exits after the game closes and the outbox is empty`;
  - `does not exit while a run is open`;
  - `second instance exits immediately`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the whole helper suite. Expected: PASS.

### Task 9: Package as one exe

**Files:**
- Create: `mod/helper/build.ps1`, `mod/helper/SkyrimRunnerHelper.spec` (if needed)

- [ ] **Step 1: Write `build.ps1`.** It runs PyInstaller `--onefile --noconsole --name SkyrimRunnerHelper` on `srhelper/__main__.py`, with the bleak WinRT hidden imports.
- [ ] **Step 2: Add `--selftest`** to `__main__`. It parses one fixture, builds a payload from a synthetic session, prints `selftest ok` and exits 0. Run the built exe with it. Expected: `selftest ok`.
- [ ] **Step 3: Check the size** is about 30 MB or less, and that the exe starts with no console window.

### Task 10: Live check without the game (needs Ryan, about 5 minutes)

- [ ] **Step 1: Set up a local target.**
  - Ryan's dev server needs `UPLOAD_TOKEN` in `.env`. Ask before adding it; it is his file.
  - Point `config.ini` at `http://localhost:3000` with that key.
  - Put a synthetic session file (a walk near Whiterun) in `TRACKER_DIR\sessions`.
- [ ] **Step 2: Run the walk.** Start the exe, then ask Ryan to walk 3 min at 3 mph and stop. After 5 min plus a margin (or with `pause_end_s` lowered to 60 via the `--test-pause-end 60` flag), the run is posted.
- [ ] **Step 3: Check the result.** The run appears on localhost with the treadmill's distance. `helper.log` is clean. The status file shows "run saved".
