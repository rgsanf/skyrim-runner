# Run tracker, part 3: Skyrim VR game plugin. Implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `SkyrimRunner.dll`, a Script Extender VR plugin that:
- records the player's position and state once a second, plus kills, hits and loading screens, to a session file;
- launches the helper when the game starts;
- shows the helper's status messages in the headset;
- keeps god mode on (like the console's `tgm`) so a run never ends in a death;
- boosts Skyrim's audio (4x by default) so it's audible over the treadmill;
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
- **VR sessions are scarce.** Only Task 1 and Task 8 need Ryan in the headset. Everything else is verified by building and by unit tests.

## Review Focus

1. **The game is paused or the console is open for minutes.** Samples keep coming with PAUSED set, and the writer never stalls the game (Task 3, by design and code review).
2. **The player character isn't loaded yet** (main menu, loading a save). No sample is written and nothing crashes on a null player (Task 3 test of `ShouldSample`).
3. **The helper exe is missing, or is already running.** The game starts normally and the plugin logs one line; there's no second helper (Task 4 test of `HelperPath`, plus the mutex check).
4. **The status file is missing, half-written or malformed.** It is ignored, with no notification spam (Task 4 test of `ParseStatus`).
5. **A disk-full or locked file in the sessions folder.** Writing failures are logged once and sampling continues (Task 3, by design and code review).
6. **God mode across loads.** Loading a second save in the same session, or Ryan typing `tgm` himself, never leaves god mode silently off after the next load. A missing or odd `config.ini` means on (Task 5 tests of `GodModeWanted`).
7. **The volume boost stays put and stays clean.** Moving the in-game volume sliders or loading another save doesn't silently drop the boost. Loud combat at 4x doesn't crackle. An odd `volume_boost` value falls back to 4x, clamped to 1..8 (Task 6 tests of `VolumeBoost`, plus the Task 8 listen check).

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

### Task 5: God mode on every load

Ryan, 2026-12-07: "There is nothing worse than dying mid run to bandits and having to start from the start… playing the game for the running, not health management."

**Files:**
- Create: `mod/plugin/src/GodMode.cpp/.h`
- Modify: `src/Format.h/.cpp` (the pure config check), `tests/FormatTests.cpp`, `src/main.cpp`

**Interfaces:**
- Produces:
  - `bool GodModeWanted(std::string_view configIni)`, a pure function. It reads `god_mode` under `[game]`, case-insensitively, and returns false only for `off`, `false`, `0` or `no`. A missing file, section or key, or any other value, means true.
  - `EnsureGodMode()`, which runs on the game thread. If god mode is wanted and currently off, it turns it on and logs `god mode on` once per load.
- **Trigger:** the SKSE messaging listener for `kPostLoadGame` and `kNewGame`. Both arrive on the main thread. Read `TRACKER_DIR\config.ini` there; it's a tiny file read once per load, which is acceptable.
- **Mechanism:** use CommonLib's god-mode state (`RE::PlayerCharacter::IsGodMode()` and its backing flag) if CommonLibVR resolves it for VR 1.4.15. Otherwise, compile and run the console command `tgm` through `RE::Script` (the standard SKSE console-command route).
  - `tgm` toggles, so never run it without knowing the current state. If the state can't be read, run `tgm` only at the first load of the process, when god mode always starts off.
  - Record the route taken as a `Ruling:`.
- The helper doesn't need to change. configparser ignores the extra `[game]` section.

- [ ] **Step 1: Write failing doctest cases** for `GodModeWanted`:
  - an empty string is true;
  - `[game]\ngod_mode = off` is false;
  - `GOD_MODE=No` is false;
  - `god_mode = on` is true;
  - `god_mode = off` under `[site]` (the wrong section) is true;
  - garbage is true.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** `GodModeWanted` and `EnsureGodMode`, and wire the listener.
- [ ] **Step 4: Build and run the tests.** Expected: clean build, tests green.

### Task 6: Volume boost

Ryan, 2026-12-08: the audio "is definitely not loud enough, and can stand being 3, 4, or 5x louder". He chose an in-game boost over a system booster.

**Files:**
- Create: `mod/plugin/src/Volume.cpp/.h`
- Modify: `src/Format.h/.cpp` (the pure config check), `tests/FormatTests.cpp`, `src/main.cpp`

**Interfaces:**
- Produces:
  - `float VolumeBoost(std::string_view configIni)`, a pure function. It reads `volume_boost` under `[game]`, case-insensitively. A missing or unparsable value gives 4.0; anything else is clamped to [1.0, 8.0].
  - `ApplyVolumeBoost(float gain)`, which runs once audio is up (`kDataLoaded`) and again on `kPostLoadGame`/`kNewGame`, and logs `volume boost <gain>x via <route>`.
- **Route.** Find it in a short spike and record it as a `Ruling:`. Preferred order:
  1. Gain on Skyrim's XAudio2 mastering voice (`IXAudio2MasteringVoice::SetVolume(gain)`; XAudio2 accepts values above 1.0), with XAudio2's mastering limiter effect (`FXMasteringLimiter` from XAPOFX) on that voice so peaks don't clip. Get the voice from CommonLibVR's audio manager types if exposed; otherwise hook its creation at startup. Sliders don't touch this voice, so the boost survives menu changes.
  2. Fallback: set the master `BGSSoundCategory` volume to `gain`, then re-apply on every load and whenever the audio settings menu closes. This only helps if the engine doesn't clamp to 1.0. If it does, say so in the ruling.

  If neither route amplifies, stop and report. Ryan's fallback is a system booster (Equalizer APO at about +12 dB with a limiter), which needs no plugin code.
- **Safety:** this runs on the game thread only where the API requires it, and never blocks. Any failure is logged once and the game carries on at normal volume.

- [ ] **Step 1: Write failing doctest cases** for `VolumeBoost`:
  - an empty string gives 4.0;
  - `[game]\nvolume_boost = 3` gives 3.0;
  - `volume_boost = 20` gives 8.0;
  - `volume_boost = 0.5` gives 1.0;
  - `volume_boost = loud` gives 4.0;
  - the key under `[site]` gives 4.0.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Spike the route, then implement.** Record the route as a `Ruling:`.
- [ ] **Step 4: Build and run the tests.** Expected: clean build, tests green. The loudness itself is checked by ear in Task 8.

### Task 7: Mod package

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
  It also covers:
  - what the headset messages mean, and where the logs are;
  - the `[game]` settings in `config.ini`: god mode is on by default (`god_mode = off` turns it off), and the volume boost defaults to 4x (`volume_boost = 1` to `8`; 1 is off).
- [ ] **Step 3: Run** the script. Expected: the zip exists with exactly those two files. `dist/` is git-ignored.

### Task 8: End-to-end in VR (needs Ryan, about 15 minutes)

- [ ] **Step 1: Install the zip.** Ryan removes the Task 1 test mod and installs the zip via Vortex.
  - Set `config.ini` to the live site, or to `http://localhost:3000` with the dev server's `UPLOAD_TOKEN` if Vercel isn't set up yet. Ask Ryan which.
- [ ] **Step 2: Ask Ryan to play this script:**
  1. Launch Skyrim VR and load a save outdoors.
  2. Check that "Skyrim Runner: treadmill connected" appears once the console is awake.
  3. Start the belt and run 5 min along a road.
  4. Get into one fight (pause the belt, swing the weight). Let the enemy land a few hits: health shouldn't drop (god mode). Check by ear that the game is clearly louder over the running belt, and that the fight doesn't crackle (volume boost; adjust `volume_boost` if needed).
  5. Run 2 more min, go through one door and back out.
  6. Stop the belt and wait for "run saved" (or use a lowered pause-end setting for the test; see helper Task 10).
- [ ] **Step 3: Verify the artifacts:**
  - the session file has samples, the fight's `hit`/`kill` lines and `load` lines;
  - `helper.log` is clean, and `SkyrimRunner.log` has `god mode on` and `volume boost 4x via …` after the load;
  - the run is on the site with its path on the road near where he ran, a swords marker, and correct treadmill distance.
  Look at screenshots of the map and compare the line with the printed road. The spec's acceptance is within about 6 px. If it's worse, add control points or adjust the snap tolerance (site plan Task 3) and record a `Ruling:`.
- [ ] **Step 4: Report** to Ryan what was verified, and any follow-ups.
