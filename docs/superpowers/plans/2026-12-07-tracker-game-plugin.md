# Run tracker, part 3: Skyrim VR game plugin. Implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `SkyrimRunner.dll`, a Script Extender VR plugin that:
- records the player's position and state once a second, plus kills, hits and loading screens, to a session file;
- launches the helper when the game starts;
- shows the helper's status messages in the headset;
- ships with the helper as one mod installable with Vortex.

**Architecture:**
- **Game thread:** the plugin does almost nothing here. A background thread wakes every second and queues a tiny task through SKSE's task interface. That task copies the player's state into a struct on the game thread. A writer thread formats it and appends it to the file.
- **Game events** (death, hit, loading menu) are recorded by event sinks that only stamp the time and push to the same queue.
- **Testing:** formatting and flag logic are pure functions, unit-tested in a separate test exe.

**Tech Stack:**
- C++23, MSVC (Visual Studio 2022);
- CMake (from VS 2019 Build Tools, or VS 2022's own), plus vcpkg (cloned into `mod/plugin/vcpkg` or `VCPKG_ROOT`);
- CommonLibVR (alandtse, `ng` branch), falling back to CommonLibSSE-NG with VR enabled;
- spdlog, and doctest for the unit tests.

**Spec:** `docs/superpowers/specs/2026-12-07-in-game-run-tracker-design.md`. **Formats:** `docs/superpowers/plans/2026-12-07-tracker-formats.md` (binding for §1–§2). **Needs:** the helper exe from part 2 for packaging and the end-to-end test.

## Global Constraints

- **Target:** Skyrim VR 1.4.15, SKSE VR 2.0.12, Address Library for VR (`version-1-4-15-0.csv`, already installed). Must coexist with VRIK, SkyUI and SkyrimVRESL.
- **No .esp, no Papyrus.**
- **Game thread:** never block it. No file, Bluetooth or network I/O on it. The per-second task copies at most ~10 values.
- **Errors:** any exception in plugin threads is caught and logged to `TRACKER_DIR\SkyrimRunner.log`. The plugin never terminates the game.
- **Code location:** `mod/plugin/`. Build output and vcpkg are git-ignored. Work on `main`. No commits or pushes unless Ryan asks.
- **VR sessions are scarce.** Only Task 1 and Task 6 need Ryan in the headset. Everything else is verified by building and by unit tests.

## Review Focus

1. **The game is paused or the console is open for minutes.** Samples keep coming with PAUSED set, and the writer never stalls the game (Task 3, by design and code review).
2. **The player character isn't loaded yet** (main menu, loading a save). No sample is written and nothing crashes on a null player (Task 3 test of `ShouldSample`).
3. **The helper exe is missing, or is already running.** The game starts normally and the plugin logs one line; there's no second helper (Task 4 test of `HelperPath`, plus the mutex check).
4. **The status file is missing, half-written or malformed.** It is ignored, with no notification spam (Task 4 test of `ParseStatus`).
5. **A disk-full or locked file in the sessions folder.** Writing failures are logged once and sampling continues (Task 3, by design and code review).

---

### Task 1: Toolchain spike, a hello plugin that loads in VR (needs Ryan, about 3 minutes in VR)

**Files:**
- Create: `mod/plugin/CMakeLists.txt`, `mod/plugin/vcpkg.json`, `mod/plugin/vcpkg-configuration.json`, `mod/plugin/CMakePresets.json`, `mod/plugin/src/main.cpp`, `mod/plugin/src/PCH.h`

- [ ] **Step 1: Set up the build.** Pull CommonLibVR at a pinned commit, via its vcpkg port or a git submodule (whichever its README on the `ng` branch documents). Configure with `ENABLE_SKYRIM_VR=ON` and SE/AE off. Plugin name `SkyrimRunner`, version `0.1.0`.
- [ ] **Step 2: Make it log.** On `SKSEPluginLoad`, it initializes spdlog to `TRACKER_DIR\SkyrimRunner.log` and logs `SkyrimRunner 0.1.0 loaded`. On `kDataLoaded`, it logs `data loaded`.
- [ ] **Step 3: Build Release.** Expected: `SkyrimRunner.dll`.
  - If CommonLibVR won't configure or build after a reasonable effort, switch to CommonLibSSE-NG (Color-Glass vcpkg registry) with `ENABLE_SKYRIM_VR`, and record `Ruling:` with the reason.
- [ ] **Step 4: Install it.** Package the DLL as a temporary Vortex mod zip (`SKSE/Plugins/SkyrimRunner.dll`). Ask Ryan (AskUserQuestion) to install it and launch Skyrim VR to the main menu, then quit.
- [ ] **Step 5: Check the result.** The log has both lines. `sksevr.log` lists SkyrimRunner as loaded with no errors.

### Task 2: Pure formatting and flag logic, with unit tests

**Files:**
- Create: `mod/plugin/src/Format.h`, `mod/plugin/src/Format.cpp`, `mod/plugin/tests/FormatTests.cpp`
- Modify: `CMakeLists.txt` (test target `SkyrimRunnerTests`, using no CommonLib types)

**Interfaces:**
- Produces:
  - `struct PlayerState { bool loaded; bool paused; bool loading; bool mounted; bool sitting; bool dead; bool inCombat; bool interior; uint32_t worldspace; float x, y, z; };`
  - `uint32_t Flags(const PlayerState&)` (formats §1 bit values).
  - `bool ShouldSample(const PlayerState&)` (false when `!loaded`).
  - `std::string SampleLine(int64_t tMs, const PlayerState&)`, giving `{"k":"s","t":..,"ws":..,"x":..,"y":..,"z":..,"f":..}` with integer rounding, and `ws` set to 0 when interior.
  - `std::string EventLine(std::string_view k, int64_t tMs)`.
  - `std::string StartLine(int64_t tMs, std::string_view version)`.
  - `std::optional<std::pair<int64_t, std::string>> ParseStatus(std::string_view json)`, returning seq and text. It is a minimal parser for the formats §2 shape and returns nullopt on anything else.
  - `std::wstring HelperPath(std::wstring_view pluginDllPath)`, giving `<dir of dll>\SkyrimRunner\SkyrimRunnerHelper.exe`.

- [ ] **Step 1: Write failing doctest cases:**
  - every flag bit individually, and all combined (=63);
  - `ShouldSample` false when not loaded;
  - `SampleLine` rounds -2510.6 to -2511 and writes `ws` 0 for interiors;
  - the lines parse as JSON (check with a tiny inline check: braces balanced, keys present);
  - `ParseStatus` accepts `{"v":1,"seq":12,"text":"Skyrim Runner: run started"}` and rejects truncated text, a missing seq and a non-JSON string;
  - `HelperPath` from `X:\...\Data\SKSE\Plugins\SkyrimRunner.dll`.
- [ ] **Step 2: Build and run** `SkyrimRunnerTests`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: all pass.

### Task 3: Sampler, events and session writer

**Files:**
- Create: `mod/plugin/src/Sampler.cpp/.h`, `mod/plugin/src/SessionWriter.cpp/.h`, `mod/plugin/src/Events.cpp/.h`
- Modify: `src/main.cpp`

**Interfaces:**
- Consumes: Task 2's functions.
- Produces:
  - `SessionWriter`: opens `TRACKER_DIR\sessions\<UTC>.jsonl` and writes `StartLine`. `Push(std::string line)` is thread-safe. A writer thread appends and flushes every ≤1 s. `Stop()` writes the `end` line and joins the thread. A write failure is logged once per minute.
  - `Sampler`: a `std::jthread` with a 1 s period. Each tick does `SKSE::GetTaskInterface()->AddTask(...)`, which:
    - reads `RE::PlayerCharacter::GetSingleton()` (null-safe);
    - fills `PlayerState`: paused from `RE::UI::GetSingleton()->GameIsPaused()`, loading from `IsMenuOpen(RE::LoadingMenu::MENU_NAME)`, mounted from `IsOnMount()`, sitting from `AsActorState()->GetSitSleepState() != kNormal`, dead from `IsDead()`, in combat from `IsInCombat()`, interior from `GetParentCell()->IsInteriorCell()`, worldspace from `GetWorldspace()` form ID, and position from `GetPosition()`;
    - calls `Push(SampleLine(...))` when `ShouldSample`.
  - `Events`: sinks for `RE::TESDeathEvent` (killer is player → `kill`), `RE::TESHitEvent` (cause is player and target is an actor that isn't the player → `hit`) and `RE::MenuOpenCloseEvent` (LoadingMenu opening → `load`). Each pushes an `EventLine`.
- Lifecycle:
  - on `kDataLoaded`: start the writer, sampler and event sinks;
  - when the game quits (`kPostSave` is not reliable): register an `atexit`/`DLL_PROCESS_DETACH`-safe `Stop` that writes `end` if it can.
  - Exact VR member names may differ: follow CommonLibVR headers and record any `Ruling:`.

- [ ] **Step 1: Build Release and the tests.** Expected: clean build and tests green.
- [ ] **Step 2: Self-review against Review Focus 1, 2 and 5.** Nothing blocking on the game thread; null player handled; write errors throttled. Fix before moving on.

### Task 4: Launch the helper and show status messages

**Files:**
- Create: `mod/plugin/src/Helper.cpp/.h`, `mod/plugin/src/Status.cpp/.h`
- Modify: `src/main.cpp`

**Interfaces:**
- Produces:
  - `LaunchHelperIfNeeded()`. If `OpenMutexW(SYNCHRONIZE, FALSE, L"SkyrimRunnerHelper")` succeeds, the helper is already running. Otherwise it calls `CreateProcessW(HelperPath(...))` with `DETACHED_PROCESS | CREATE_NO_WINDOW`, working dir `TRACKER_DIR`. A missing exe gives one log line.
  - `StatusPoller`: on its own 2 s timer (it may share the sampler thread), reads `status.json` and `ParseStatus`. The first read sets the baseline. When seq increases, it does `AddTask([text]{ RE::DebugNotification(text.c_str()); })`.

- [ ] **Step 1: Add the doctest case** `HelperPath` (done in Task 2) and `ParseStatus` baseline behaviour, as a small pure `StatusTracker::Next(seq, text) -> optional<text>` with tests:
  - the first call gives nullopt (baseline);
  - a higher seq gives the text;
  - the same or a lower seq gives nullopt.
- [ ] **Step 2: Implement.** Build. Expected: clean, tests green.

### Task 5: Mod package

**Files:**
- Create: `mod/build-mod.ps1`, `mod/README.md`

- [ ] **Step 1: Write `build-mod.ps1`.**
  - It builds the plugin (Release) and runs the tests.
  - It builds the helper (`mod/helper/build.ps1`).
  - It assembles `dist/SkyrimRunner-<version>.zip` with:
    - `SKSE/Plugins/SkyrimRunner.dll`
    - `SKSE/Plugins/SkyrimRunner/SkyrimRunnerHelper.exe`
- [ ] **Step 2: Write `mod/README.md`.** Install with Vortex (Mods → Install From File). One-time setup:
  - put the site URL and upload key in `config.ini` (its path, and that the helper creates it on first launch);
  - set `UPLOAD_TOKEN` in Vercel.
  It also covers what the headset messages mean, and where the logs are.
- [ ] **Step 3: Run** the script. Expected: the zip exists with exactly those two files. `dist/` is git-ignored.

### Task 6: End-to-end in VR (needs Ryan, about 15 minutes)

- [ ] **Step 1: Install the zip.** Ryan removes the Task 1 test mod and installs the zip via Vortex.
  - Set `config.ini` to the live site, or to `http://localhost:3000` with the dev server's `UPLOAD_TOKEN` if Vercel isn't set up yet. Ask Ryan which.
- [ ] **Step 2: Ask Ryan to play this script:**
  1. Launch Skyrim VR and load a save outdoors.
  2. Check that "Skyrim Runner: treadmill connected" appears once the console is awake.
  3. Start the belt and run 5 min along a road.
  4. Get into one fight (pause the belt, swing the weight).
  5. Run 2 more min, go through one door and back out.
  6. Stop the belt and wait for "run saved" (or use a lowered pause-end setting for the test; see helper Task 10).
- [ ] **Step 3: Verify the artifacts:**
  - the session file has samples, the fight's `hit`/`kill` lines and `load` lines;
  - `helper.log` is clean;
  - the run is on the site with its path on the road near where he ran, a swords marker, and correct treadmill distance.
  Look at screenshots of the map and compare the line with the printed road. The spec's acceptance is within about 6 px. If it's worse, add control points or adjust the snap tolerance (site plan Task 3) and record a `Ruling:`.
- [ ] **Step 4: Report** to Ryan what was verified, and any follow-ups.
