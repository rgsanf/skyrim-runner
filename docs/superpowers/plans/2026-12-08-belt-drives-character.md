# The belt drives the character: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** while the treadmill belt moves, the Skyrim VR character auto-moves forward at the belt's real speed (1:1). It stops when the belt stops or the readings go stale.

**Architecture:**
- **Helper:** the Python helper already reads the belt about every 0.66 s. It also publishes speed and moving to a named shared-memory block, using a seqlock.
- **Plugin thread:** a new plugin thread reads the block every 250 ms and judges freshness on its own steady clock.
- **Game-thread task:** a task on the game thread decides whether to drive. While driving it sets `PlayerControls::data.autoMove` and `running`, and holds a tracked temporary SpeedMult modifier so the current gait's base speed matches the belt.
- **Saves:** an SKSE co-save record undoes that modifier on load, so a save never keeps it.
- **Testing:** pure logic lives in `SkyrimRunnerFormat`, with doctest tests. Only the glue touches CommonLib.

**Tech Stack:** C++23, CommonLibVR (pinned), SKSE VR 2.0.12, doctest; Python 3.13 helper with pytest; Win32 named file mapping.

**Spec:** `docs/superpowers/specs/2026-12-08-belt-drives-character-design.md`

## Global Constraints

- **Treadmill:** read-only. No GATT writes, no FTMS control point, nothing new on Bluetooth. `mod/helper/tests/test_read_only.py` must keep passing.
- **1 mph is 31.2884 game units/s:** `5280 / 3600 × 21.333`, with 21.333 units per foot as in `lib/track.ts`.
- **Gait base forward speeds** at SpeedMult 100, read from Skyrim VR's `Skyrim.esm` MOVT records (`NPC_Default_MT`, `NPC_Sneaking_MT`, `NPC_Sprinting_MT`), in units/s:
  - walk 80.1, run 370.0, sprint 500.0;
  - sneak walk 47.2, sneak run 222.0.
  - (The 2026-12-08 run measured about 338 for a run; the logs calibrate this later.)
- **Walk or run:** `running` = belt ≥ 3.5 mph.
- **Sprint and sneak** never change the speed: the SpeedMult for the gait the player is in gives belt speed.
- **SpeedMult** is clamped to [10, 300].
- **Shared memory:** `Local\SkyrimRunnerBelt`, 32 bytes, little-endian:

| Offset | Type | Value |
|---|---|---|
| 0 | u32 | magic `0x544C4542` (the bytes `BELT`) |
| 4 | u32 | version 1 |
| 8 | u32 | seq (odd while writing, even when done; +2 per publish) |
| 12 | f32 | speed in mph |
| 16 | u32 | moving, 0 or 1 |
| 20–31 | | zero |

- **Freshness:** fresh only if seq changed within the last 2000 ms on the plugin's steady clock. The first seq seen is a baseline and does not count as fresh.
- **Polling:** the plugin polls every 250 ms. It retries opening the block every 5 s.
- **Config:** `[game] belt_drives`, default on. It is off only for off, false, 0 or no. On, true, 1 or yes mean on; any other non-empty value means on and is warned about.
- **Co-save:** unique id `'SKRN'`, record `'BLTD'` version 1, payload one float: the SpeedMult delta the plugin had applied at save time.
- **Version:** 0.3.0 (CMakeLists.txt project and vcpkg.json version-string).
- **Commits:** local commits on `main` only. No `Co-authored-by` or any other attribution trailer. Never push unless the owner asks.
- **Plugin rules** (as for the rest of the plugin):
  - no file I/O, waits or logging on the game thread;
  - every game-thread lambda is wrapped in try/catch;
  - objects are leaked on purpose, never destroyed.

## Review Focus

1. **The helper dies mid-run, leaving `moving = 1` in the block.** The plugin must stop within about 2 s, because seq stops changing. A test in Task 3 (BeltFreshness) covers this.
2. **The game starts while an old block still says moving** (the helper ran earlier). The plugin must not drive until seq changes. A test in Task 3 covers the baseline.
3. **A torn or garbage block** (wrong magic or version, odd seq, NaN, negative or over 30 mph speed) must read as "no reading", never as a speed. A test in Task 3 covers ReadBelt.
4. **A sprint or sneak while driving** must give belt speed, not the walk/run SpeedMult. A test in Task 3 covers SpeedMultFor per gait.
5. **A save made mid-run, then loaded,** must not keep the modifier. Task 5 covers this with a co-save that records the delta and a kPostLoadGame step that undoes it. It can't be unit-tested, so Task 5's log lines must show it ("belt drive: undid SpeedMult delta -57.7 from the save").

---

### Task 1: The helper publishes belt speed to shared memory

**Files:**
- Create: `mod/helper/srhelper/beltshare.py`
- Test: `mod/helper/tests/test_beltshare.py`
- Modify: `docs/superpowers/plans/2026-12-07-tracker-formats.md` (new section "5. Belt share: helper writes, plugin reads", with the layout table and the freshness rule from Global Constraints)

**Interfaces:**
- Produces:
  - `NAME = "Local\\SkyrimRunnerBelt"`, `SIZE = 32`, `MAGIC = 0x544C4542`, `VERSION = 1`
  - `pack_into(buf, seq: int, mph: float, moving: bool) -> None`: writes the whole layout. Pure, and works on a `bytearray` or an `mmap`.
  - `class BeltShare`:
    - `__init__(self, opener: Callable[[], Any] = _open_mapping)`
    - `publish(self, mph: float, moving: bool) -> None`
    - `close(self) -> None`
  - `class NullBeltShare`: the same methods, doing nothing.
- `BeltShare` details:
  - It opens lazily on the first publish. If opening fails, it logs `belt share: could not open shared memory: …` at most once every 600 s and retries on the next publish.
  - `publish` never raises.
  - **Seqlock write order:** set seq to odd (seq+1), write mph and moving, then set seq to even (seq+2).
  - `close` publishes `(0.0, False)` and closes the mapping.

- [ ] **Step 1: Write the failing tests.** Use these cases:
  - `pack_into(bytearray(32), 4, 5.0, True)` unpacks with `struct.unpack_from("<IIIfI", b)` as `(0x544C4542, 1, 4, 5.0, 1)`, and bytes 20 to 31 are zero.
  - With a fake opener returning a `bytearray(32)`:
    - two `publish(5.0, True)` calls leave seq 4;
    - while `publish` writes, the seq it first sets is odd (record the seq the fake sees at the speed write);
    - after `close()` the block says speed 0.0, moving 0.
  - An opener that raises makes `publish` neither raise nor log twice within 600 s (inject `now`).
  - The real `mmap.mmap(-1, 32, tagname=f"Local\\SkyrimRunnerBeltTest{os.getpid()}")` round-trips one `publish`. Read it back through a second `mmap` of the same tagname.
- [ ] **Step 2: Run** `.venv\Scripts\python -m pytest tests/test_beltshare.py -q` (from `mod/helper`). Expected: FAIL (no module).
- [ ] **Step 3: Implement** `beltshare.py` as specified, and add section 5 to the formats doc.
- [ ] **Step 4: Run** `.venv\Scripts\python -m pytest -q`. Expected: all pass, including `test_read_only.py`.
- [ ] **Step 5: Commit**

```bash
git add mod/helper/srhelper/beltshare.py mod/helper/tests/test_beltshare.py docs/superpowers/plans/2026-12-07-tracker-formats.md
git commit -m "Helper belt share: a 32-byte named shared-memory block (Local\SkyrimRunnerBelt) with the belt's speed and moving flag behind a seqlock, for the plugin to read; nothing is sent to the treadmill"
```

---

### Task 2: The app publishes on every reading, on link loss and on shutdown

**Files:**
- Modify: `mod/helper/srhelper/app.py`
- Test: `mod/helper/tests/test_app.py`

**Interfaces:**
- Consumes: Task 1's `BeltShare` and `NullBeltShare`.
- Produces: `Deps.belt_share: Any = field(default_factory=NullBeltShare)`. `real_deps` passes `BeltShare()`.

- [ ] **Step 1: Write the failing tests** in `test_app.py`, with a `FakeBeltShare` that records `publish` calls and `close`:
  - **A reading** with `speed_kmh=8.04672` publishes `(5.0, True)` (mph to 6 decimal places).
  - **A reading** with `speed_kmh=0` publishes `(0.0, False)`.
  - **A reading with `speed_kmh=None`** after one at 8.04672 publishes `(5.0, True)`, the last known speed.
  - **`_link_down`** after a moving reading publishes `(0.0, False)`.
  - **`App.run()` returning** calls `close()` once.
- [ ] **Step 2: Run** `.venv\Scripts\python -m pytest tests/test_app.py -q`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
  - `_on_reading` keeps `self._last_speed_kmh` (None until the first speed) and publishes `kmh / 1.609344` and `> 0`.
  - `_link_down` publishes `(0.0, False)`, even when it returns early because it was already disconnected.
  - `run()`'s `finally` calls `self.d.belt_share.close()` in its own try/except.
  - A publish failure never touches recording, because `BeltShare` never raises.
- [ ] **Step 4: Run** `.venv\Scripts\python -m pytest -q`. Expected: all pass.
- [ ] **Step 5: Commit**

```bash
git add mod/helper/srhelper/app.py mod/helper/tests/test_app.py
git commit -m "Helper publishes the belt to the plugin: every treadmill reading's speed (the last known one when a reading has none), stopped on link loss, and stopped again on shutdown"
```

---

### Task 3: The plugin's belt-drive logic (pure)

**Files:**
- Create: `mod/plugin/src/BeltDrive.h`, `mod/plugin/src/BeltDrive.cpp` (in the `SkyrimRunnerFormat` library)
- Test: `mod/plugin/tests/BeltDriveTests.cpp`
- Modify: `mod/plugin/CMakeLists.txt`:
  - add `src/BeltDrive.cpp` to `SkyrimRunnerFormat`;
  - add `tests/BeltDriveTests.cpp` to `SkyrimRunnerTests`.

**Interfaces:** all names in `namespace sr`:
- `struct BeltReading { std::uint32_t seq; float mph; bool moving; };`
- `std::optional<BeltReading> ReadBelt(std::span<const std::byte, 32> block) noexcept;`
  - nullopt for a wrong magic or version, an odd seq, `mph` that is non-finite, below 0 or above 30, or `moving` not 0 or 1;
  - it reads seq, then the fields, then seq again, and returns nullopt if the two seq reads differ. On the game's live mapping it reads through `std::atomic_ref<const std::uint32_t>` for seq; on test buffers the two reads are equal.
- `class BeltFreshness`:
  - `void Seen(std::uint32_t seq, std::int64_t nowMs) noexcept;`
  - `bool Fresh(std::int64_t nowMs) const noexcept;`
  - `static constexpr std::int64_t kFreshMs = 2000;`
- `enum class Gait { Walk, Run, Sprint, SneakWalk, SneakRun };`
- `Gait GaitFor(float mph, bool sprinting, bool sneaking) noexcept;`
  - sprinting gives Sprint;
  - otherwise sneaking gives SneakRun at ≥ 3.5 mph, else SneakWalk;
  - otherwise Run at ≥ 3.5 mph, else Walk.
- `float BaseSpeed(Gait) noexcept;`: the Global Constraints values.
- `const char* GaitName(Gait) noexcept;`: "walk", "run", "sprint", "sneak walk", "sneak run".
- `inline constexpr float kRunFromMph = 3.5f, kUnitsPerSecPerMph = 31.2884f, kMinSpeedMult = 10.f, kMaxSpeedMult = 300.f;`
- `float SpeedMultFor(float mph, Gait) noexcept;`: `clamp(100 × mph × kUnitsPerSecPerMph / BaseSpeed(g), 10, 300)`.
- `struct DriveInputs { bool enabled, fresh, moving, gameLoaded, menuOpen, mounted, dead, sitting; float mph; };`
- `struct DriveDecision { bool drive; const char* reason; };` The reasons, checked in this order:
  1. "belt_drives is off"
  2. "no game loaded"
  3. "no fresh belt reading"
  4. "belt stopped" (when not moving or mph ≤ 0)
  5. "a menu is open"
  6. "mounted"
  7. "sitting"
  8. "dead"
  9. "driving"
- `DriveDecision Decide(const DriveInputs&) noexcept;`

- [ ] **Step 1: Write the failing tests** in `BeltDriveTests.cpp`. Build each block with a small helper that writes the layout into a `std::array<std::byte, 32>`.
  - **ReadBelt:**
    - a valid block (seq 4, 5.0 mph, moving 1) reads as `{4, 5.0f, true}`;
    - each of these reads as nullopt: magic `0`, version 2, seq 5, mph NaN, mph −1, mph 31, moving 2.
  - **BeltFreshness:**
    - `Seen(4, 0)` then `Fresh(100)` is false (the baseline);
    - `Seen(6, 500)` then `Fresh(2500)` is true and `Fresh(2501)` is false;
    - `Seen(6, 1000)` again (the same seq) doesn't refresh, so `Fresh(2501)` stays false.
  - **GaitFor:**
    - `(3.4, false, false)` is Walk, `(3.5, false, false)` is Run;
    - `(5, true, false)` is Sprint, `(5, true, true)` is Sprint;
    - `(5, false, true)` is SneakRun, `(2, false, true)` is SneakWalk.
  - **SpeedMultFor:**
    - Run at 5 mph ≈ 42.28;
    - Walk at 3 mph ≈ 117.19;
    - Sprint at 5 mph ≈ 31.29;
    - SneakRun at 5 mph ≈ 70.47;
    - Sprint at 1 mph = 10 (clamped);
    - Walk at 30 mph = 300 (clamped).
    Use `doctest::Approx(...).epsilon(0.001)`.
  - **Every SpeedMultFor result gives belt speed:** for every gait at 4 mph, `BaseSpeed(g) × SpeedMultFor(4, g) / 100 ≈ 4 × 31.2884`, unless clamped.
  - **Decide:**
    - all inputs good gives `{true, "driving"}`;
    - each failing input alone gives its reason;
    - when several fail, the reason is the first in the order above.
- [ ] **Step 2: Configure, build and run the tests** (from `mod/plugin`):

```powershell
cmake --preset vr; cmake --build --preset vr-release -j 8 --target SkyrimRunnerTests; .\build\Release\SkyrimRunnerTests.exe
```

Expected: FAIL to compile (no `BeltDrive.h`).
- [ ] **Step 3: Implement** `BeltDrive.h` and `BeltDrive.cpp` as specified.
- [ ] **Step 4: Rebuild and run** the same command. Expected: all test cases pass, the existing ones included.
- [ ] **Step 5: Commit**

```bash
git add mod/plugin/src/BeltDrive.h mod/plugin/src/BeltDrive.cpp mod/plugin/tests/BeltDriveTests.cpp mod/plugin/CMakeLists.txt
git commit -m "Plugin belt-drive logic: read the helper's belt block (seqlock, sane values only), freshness on the plugin's own clock with the first sight a baseline, the gait the player is in, the SpeedMult that makes that gait move at the belt's speed (sprint and sneak included, clamped 10-300), and when to drive"
```

---

### Task 4: `belt_drives` in config.ini

**Files:**
- Modify: `mod/plugin/src/Format.h`, `mod/plugin/src/Format.cpp`
- Test: `mod/plugin/tests/FormatTests.cpp`

**Interfaces:**
- Produces: `GameSettings::beltDrives` (`bool`, default `true`) and `bool BeltDrivesWanted(std::string_view configIni)`, parsed with the same words as `god_mode`. `GameSettingsWarnings` adds `config: belt_drives "<value>" not understood, using on`, after god_mode's line.

- [ ] **Step 1: Write the failing tests**:
  - `BeltDrivesWanted("")` and `BeltDrivesWanted("[game]\nbelt_drives = on\n")` are true;
  - off, False, 0 and NO are false;
  - `ParseGameSettings("[game]\nbelt_drives = off\n").beltDrives` is false;
  - `GameSettingsWarnings("[game]\nbelt_drives = sometimes\n")` gives `Lines{ R"(config: belt_drives "sometimes" not understood, using on)" }`;
  - `GameSettingsWarnings("[game]\ngod_mode = sure\nbelt_drives = maybe\n")` lists god_mode's line first.
- [ ] **Step 2: Build and run** as in Task 3. Expected: FAIL to compile (no `BeltDrivesWanted`).
- [ ] **Step 3: Implement.** Reuse `kGodModeOff` and `kGodModeOn` (rename them `kOffWords` and `kOnWords`, since they are now shared).
- [ ] **Step 4: Build and run.** Expected: all pass.
- [ ] **Step 5: Commit**

```bash
git add mod/plugin/src/Format.h mod/plugin/src/Format.cpp mod/plugin/tests/FormatTests.cpp
git commit -m "config.ini [game] belt_drives: on unless off, false, 0 or no; a value not understood is logged and means on"
```

---

### Task 5: The plugin drives the character

**Files:**
- Create: `mod/plugin/src/BeltDriver.h`, `mod/plugin/src/BeltDriver.cpp` (CommonLib; added to the `SkyrimRunner` target's sources)
- Modify: `mod/plugin/src/main.cpp`, `mod/plugin/CMakeLists.txt`

**Interfaces:**
- Consumes: everything from Task 3, plus `GameSettings::beltDrives` from Task 4.
- Produces `class sr::BeltDriver`:
  - `bool Start() noexcept;`
  - `static void SetEnabled(bool) noexcept;`
  - `static void OnRevert() noexcept;`
  - `static void OnSave(SKSE::SerializationInterface*) noexcept;`
  - `static void OnLoad(SKSE::SerializationInterface*) noexcept;`
  - `static void OnPostLoad() noexcept;` (game thread, at kPostLoadGame and kNewGame)

This task is the CommonLib glue. Its decisions are unit-tested in Task 3; what is left can only be checked in the game. So each step's check is a clean build plus the log lines below, which the owner's first headset run confirms.

- [ ] **Step 1: The poll thread.**
  - **Thread:** a `std::jthread` running every 250 ms; it falls behind and resyncs as `Sampler::Run` does.
  - **Opening the block:** every 5 s while it isn't open, try
    `OpenFileMappingW(FILE_MAP_READ, FALSE, L"Local\\SkyrimRunnerBelt")` and
    `MapViewOfFile(..., FILE_MAP_READ, 0, 0, 32)`. Log `belt drive: found the helper's belt block` once per change from not found to found, and the reverse.
  - **Each poll:** `ReadBelt`, then `BeltFreshness::Seen(seq, SteadyNowMs())` when it read something.
  - **Queuing:** queue at most one SKSE task at a time (an atomic pending flag, as in `Sampler`). Queue it when either:
    - the last decision was "driving"; or
    - the inputs the thread knows (fresh, moving, mph rounded to 0.1, enabled) changed since the last queued task.
- [ ] **Step 2: The game-thread task.**
  - **Read the game state:**
    - the `UI` singleton for `GameIsPaused()` and whether `MainMenu` or `DialogueMenu` is open (these make `menuOpen`);
    - the player for `IsOnMount()`, `IsDead()`, and `AsActorState()`'s `GetSitSleepState() != kNormal`, `IsSprinting()` and `IsSneaking()`.
  - **Decide**, then:
    - **On a change to driving:** remember `PlayerControls::data.running` (to restore later) and log `belt drive: driving at {mph:.1f} mph`.
    - **While driving:**
      1. If `data.autoMove` is false at this point (and it was set before), count it as "auto-move cleared by the game".
      2. Set `data.autoMove = true` and `data.running = mph >= kRunFromMph`.
      3. Work out the gait, and `target = SpeedMultFor(mph, gait)`.
      4. `natural = player->GetActorValue(kSpeedMult) - g_delta`.
      5. If `|natural + g_delta - target| > 0.5`, or the gait changed: `ModActorValue(kTemporary, kSpeedMult, (target - natural) - g_delta)`, set `g_delta = target - natural`, then nudge the speed recompute with `ModActorValue(kTemporary, kCarryWeight, 0.01f)` and then `-0.01f`.
      6. On a gait change, log `belt drive: gait run → sprint, SpeedMult 42.3 → 31.3`.
    - **On a change to not driving:**
      - set `data.autoMove = false`;
      - restore `running`;
      - `ModActorValue(kTemporary, kSpeedMult, -g_delta)`, `g_delta = 0`, then the CarryWeight nudge;
      - log `belt drive: stopped ({reason})`.
  - **Logging from the game thread:** it can't log, so the task sends its log lines through a lock-free hand-off (a small bounded queue like `BoundedQueue.h`), and the poll thread logs them.
- [ ] **Step 3: Measure and report.**
  - **Samples:** while driving, the task stores `(steadyMs, x, y)` of the player each run in a 40-entry ring.
  - **Once a minute while driving,** the poll thread logs from the ring (the last ≥ 3 s, horizontal only):
    `belt drive: target 5.0 mph (156 u/s), gait run, SpeedMult 42.3, actual 150 u/s (4.8 mph), auto-move cleared 0 times`.
- [ ] **Step 4: Settings and saves.**
  - **Setting:** `ApplySettings` in `main.cpp` calls `sr::BeltDriver::SetEnabled(settings.beltDrives)` on every load event. Turning it off stops driving at the next poll.
  - **Co-save registration** at `SKSEPluginLoad`:
    - `SetUniqueID('SKRN')`;
    - `SetSaveCallback`: write `'BLTD'` v1 with `g_delta`;
    - `SetRevertCallback`: `g_delta = 0` and `g_pendingUndo = 0`, since the in-memory modifier belonged to the game being left;
    - `SetLoadCallback`: read `'BLTD'` into `g_pendingUndo`.
  - **After a load:** at kPostLoadGame (loaded) and kNewGame, `OnPostLoad()` runs `ModActorValue(kTemporary, kSpeedMult, -g_pendingUndo)` when it isn't 0, then the CarryWeight nudge. It logs `belt drive: undid SpeedMult delta {g_pendingUndo:.1f} from the save` and sets `g_pendingUndo = 0`.
  - **Failures:** if the serialization interface is missing, log `belt drive: no SKSE serialization interface; a save made while driving keeps the slower speed until the belt next stops`.
- [ ] **Step 5: Wire up** in `main.cpp`: at kDataLoaded, after `StartHelper()`, create the leaked `BeltDriver` and `Start()` it. Log `belt driver started (belt block every 250 ms)` or an error.
- [ ] **Step 6: Build and run the unit tests**

```powershell
cmake --build --preset vr-release -j 8; .\build\Release\SkyrimRunnerTests.exe
```

Expected: `SkyrimRunner.dll` builds with no warnings from the new files, and all tests pass.
- [ ] **Step 7: Commit**

```bash
git add mod/plugin/src/BeltDriver.h mod/plugin/src/BeltDriver.cpp mod/plugin/src/main.cpp mod/plugin/CMakeLists.txt
git commit -m "Plugin: the treadmill belt drives the character - auto-move and walk/run from the belt, a tracked SpeedMult change so the gait the player is in moves at belt speed, stopped when the belt stops or its readings are 2 s old, undone in every save through the SKSE co-save, with start/stop, gait and once-a-minute target vs actual speed in the log"
```

---

### Task 6: Version 0.3.0, the README and the zip

**Files:**
- Modify: `mod/plugin/CMakeLists.txt` (`VERSION 0.3.0`), `mod/plugin/vcpkg.json` (`"version-string": "0.3.0"`), `mod/README.md`

- [ ] **Step 1: README.**
  - Intro list: add that the plugin "moves your character while the belt moves, at the belt's speed".
  - "Optional game settings": add `belt_drives = on` to the example, and a bullet: "`belt_drives`: while the belt moves, your character runs forward on its own at the belt's speed (5 mph on the belt is 5 mph in Skyrim), walking below 3.5 mph, and stops when the belt stops. Sprint and sneak don't change the speed. Set `belt_drives = off` to move with the thumbstick as before."
  - "Install": "get `SkyrimRunner-0.3.0.zip`".
  - "Files and logs": add one line saying the helper shares the belt's speed with the plugin through memory (no file), and that nothing is sent to the treadmill.
- [ ] **Step 2: Build the package**

```powershell
powershell -File mod\build-mod.ps1
```

Expected: the plugin's unit tests pass, the helper self-test passes, and `mod\dist\SkyrimRunner-0.3.0.zip` is printed with its sha256.
- [ ] **Step 3: Commit**

```bash
git add mod/plugin/CMakeLists.txt mod/plugin/vcpkg.json mod/README.md
git commit -m "Mod 0.3.0: the belt drives the character (belt_drives, on by default); README covers it"
```
