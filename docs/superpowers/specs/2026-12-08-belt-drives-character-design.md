# The belt drives the character

**Date:** 2026-12-08 · **Ships as:** mod 0.3.0 (plugin and helper, one zip)

## Why

Today the owner runs on the treadmill while holding the thumbstick forward to move in Skyrim VR,
and the character runs at the game's speed whatever the belt does. The owner wants the treadmill
to be the controls:
- the character moves when the belt moves and stops when it stops (ideas list: "treadmill to auto
  run");
- the belt's speed sets the character's speed (ideas list: "treadmill speed to dictate ingame
  speed").

## Decided with the owner

- **True to life, 1:1:** 5 mph on the belt is 5 mph in Skyrim. On the 2026-12-08 run the belt
  averaged 5.0 mph (max 7.0) while the character ran at about 338 game units/s (about 10.8 mph).
  1:1 roughly halves how far a run carries the owner across the map. The owner chose this over a
  scaled speed and over walk/run/sprint bands.
- **Defaults the owner was shown and didn't change:**
  - It is on by default, and `belt_drives = off` under `[game]` in config.ini turns it off.
  - Below about 3.5 mph the character walks rather than running in slow motion.
  - The log records target speed against actual speed.
  - A save never keeps a changed speed.
  - Steering is Skyrim VR's own (head or hand, as set in the game), and the thumbstick still turns.
  - It works on foot only.
- **Sprint and sneak never change the speed while the belt drives (asked after the design review):**
  the character always moves at the belt's speed, whatever the controller does. Sneaking keeps its
  stealth but moves at belt speed; sprinting adds no speed. To go faster, the owner speeds up the
  belt. (God mode is on, so there's no need to flee.) The owner chose this over sprint and sneak at
  the game's normal speeds, and over sprint at a fixed multiple of the belt.

## Goals

- **Belt moving** (a fresh reading with speed above 0): the character moves forward on its own at
  the belt's speed.
- **Belt stops, or readings go stale:** the character stops within about 2 s and its speed goes
  back to normal. Stale means the helper closed, Bluetooth dropped, or no new reading arrived
  (readings come every 0.66 s while the belt moves; the console sends nothing while it's stopped).
- **Speed follows the belt** as the owner changes it during a run.
- **The first headset run tells us** whether auto-move works in VR and how close to 1:1 the speed
  is, from `SkyrimRunner.log` alone.

## Non-goals

- Incline doesn't change anything in the game.
- The belt doesn't trigger sprint. Holding sprint or sneak on the controller still changes the
  animation and stealth, but never the speed.
- Horses are out of scope.
- Nothing changes on the site or in the upload format.
- Run tracking is untouched: the session file, helper runs and uploads stay as they are.

## Anti-goals: a failure even if it "works"

- **Anything sent to the treadmill.** The helper stays read-only: no GATT writes, no FTMS
  control point, nothing new on the Bluetooth side. The existing tripwire test
  (`tests/test_read_only.py`) must keep passing. The new code only adds a local write to shared
  memory.
- **A character that keeps running** after the belt stopped, the helper died or the data went
  stale.
- **A save that keeps a changed speed:** loading a save must never leave the character
  permanently slower or faster.
- **A game crash or a stall of the game thread.** Same rules as the rest of the plugin: no file
  I/O or waiting on the game thread, and every game-thread step is wrapped so it can't throw into
  the game.
- **Breaking what works today:** recording, uploads, status messages, god mode, the volume boost.

## Constraints

- **Platform:** Skyrim VR 1.4.15, SKSE VR 2.0.12, CommonLibVR at the commit pinned in
  `mod/plugin/CMakeLists.txt`.
- **No headset here:** only the owner can test in the headset, so every behaviour that can't be
  unit-tested must log enough to be judged from `SkyrimRunner.log` after one run.
- **Game units:** 21.333 units per foot (`lib/track.ts`), about 69.99 units per metre, so 1 mph
  is about 31.29 units/s.
- **FTMS rate:** the treadmill sends a reading about every 0.66 s while the belt moves, speed in
  km/h at 0.01 resolution (`srhelper/ftms.py`).
- **Documents folder:** the tracker folder is in Documents, which OneDrive may sync, so nothing
  may be written there every second.

## Approaches

**Moving the character**
- **Chosen: the game's own auto-move, plus the SpeedMult actor value.** While the belt moves, the
  plugin sets `PlayerControls::data.autoMove` (and `running` or not, by speed) and sets the
  player's SpeedMult so the actual speed matches the belt. The game does the moving, so steering,
  collision and slopes behave as they do now. This is the least code and the least reverse
  engineering.
  - Risk: auto-move is only known to work in flat Skyrim. Nobody has confirmed it in VR, so the
    first headset run decides.
- **Fallback: inject forward thumbstick input each frame** (hook the movement handler's thumbstick
  path). It works however VR treats auto-move, but it hooks deeper into VR code that is poorly
  mapped.
  - Built only if the first headset run shows auto-move doesn't move the character. That is a new
    design round, not part of this one.
- **Rejected: a virtual gamepad driven by the helper (ViGEm).** It needs a driver install, and
  Skyrim VR takes movement from the VR controllers, not a gamepad.

**Getting belt speed from the helper to the plugin**
- **Chosen: named shared memory.** The helper writes each reading; the plugin reads it a few times
  a second. There are no files, no locks and no disk writes.
- **Rejected: a file polled like `status.json`.** One write every 0.66 s would churn a
  OneDrive-synced folder all session, and its replace-and-retry dance adds latency.
- **Rejected: a local socket.** It adds a listener inside the game process for no gain over shared
  memory.

## Design

### Helper (Python)

- **The block:** the helper opens a small named shared-memory block, `Local\SkyrimRunnerBelt`, at
  start. Python's `mmap.mmap(-1, size, tagname=...)` creates it, or opens it if the plugin already
  holds it.
- **Layout:** fixed, little-endian, versioned:
  - a magic number and a layout version;
  - a sequence number, written seqlock-style: odd while writing, even when done;
  - the belt speed in mph as a float;
  - a moving flag.
  The exact layout is the builder's call; write it down in `docs/superpowers/plans/2026-12-07-tracker-formats.md`
  as a new section.
- **When it writes:**
  - on every treadmill reading;
  - with speed 0 and moving false on pause, disconnect, link down and helper shutdown.
  The sequence number increases on every write.
- **Failures:** a failure to create or write the block is logged (rate-limited like other helper
  errors) and never affects recording or uploads.
- **Tests:** unit tests use a fake writer, and one test round-trips the real layout through
  `mmap`.

### Plugin (C++)

- **BeltDrive thread:** a new component, started at kDataLoaded like the sampler and the status
  poller, and leaked on purpose like them.
  - Its thread opens the block when it exists, retrying about every 5 s until the helper has made
    it. It reads the block about every 250 ms.
  - **Freshness:** a reading counts as fresh only if the sequence number changed within the last
    2 s, measured on the plugin's own steady clock. This doesn't rely on the helper's clock.
  - The thread queues an SKSE task only when the drive state changes, or when the target speed
    moves by more than a small step (builder's call, about 0.1 mph). Like the sampler, at most one
    task is queued at a time.
- **The game-thread task:**
  - **Drive** when all of these hold:
    - `belt_drives` is on, and the belt is fresh and moving;
    - a game is loaded (`Sampler::GameLoaded()`);
    - the player is not mounted and not dead;
    - no menu that pauses the game is open;
    - the main menu is not open.
  - **Driving:**
    - set `autoMove`;
    - set `running` = speed ≥ 3.5 mph;
    - read the gait the player is actually in on each poll: walk, run, sprint (held on the
      controller), or sneaking at a walk or a run;
    - set SpeedMult so that **that gait's** base speed × SpeedMult/100 = belt mph × 31.29 units/s.
      Starting or stopping a sprint or sneak changes the gait, so the next poll (within about
      250 ms) re-queues the task even if the belt speed hasn't changed;
    - force the game to recompute movement speed (SpeedMult alone doesn't take effect until it
      does; the usual trick is a tiny CarryWeight nudge and back, applied the same frame).
  - **Re-assert while driving:** each poll sets `autoMove` again, so a brushed stick can't stop the
    character for good while the belt runs.
  - **Stop:** clear `autoMove`, remove the plugin's SpeedMult change, and recompute.
- **Base speeds:** each gait's base speed (walk, run, sprint, sneak walk, sneak run) should come
  from the player's movement type at run time if CommonLibVR exposes it (BGSMovementType forward
  speeds; sprint and sneak have their own movement types).
  - Otherwise use constants: run about 340 units/s at SpeedMult 100, measured on 2026-12-08; the
    others read from Skyrim.esm's movement types, or measured on the first run.
  - Mark which was used in the log.
- **Applying the speed change:**
  - The plugin changes SpeedMult only by a modifier amount it tracks itself (for example the
    temporary modifier), never by overwriting the base value, so other effects on SpeedMult
    survive.
  - It clamps the result to a sane range (builder's call, about 10–300).
  - The rest of the game sees the normal SpeedMult as soon as the drive stops.
- **Saves never keep the change:** the plugin uses the SKSE serialization interface (a co-save
  record).
  - On save, it records the SpeedMult modifier it had applied at that moment.
  - On load, it removes that amount before anything else. A save made mid-run (an autosave on a
    loading door) therefore loads at normal speed.
  - On revert or new game, the plugin's own record starts at zero.
- **Logging (`SkyrimRunner.log`):**
  - each start and stop of driving, with the reason (belt stopped, stale, mounted, menu, setting
    off);
  - each gait change while driving (for example "gait run → sprint, SpeedMult 46 → 31");
  - once a minute while driving: target mph, the SpeedMult applied, the gait, and the actual
    speed measured from the player's position over the last few seconds (horizontal units/s and
    mph). This is how the first run judges 1:1;
  - whether `autoMove` stayed set after the game's own input processing, so a VR override shows up;
  - the shared-memory block found or not found, once per change.
- **Config:** `belt_drives` goes in the `[game]` section:
  - it is parsed by `fmt_::ParseGameSettings` next to `god_mode` and `volume_boost`, with the same
    true/false words;
  - a value it doesn't understand is listed by `GameSettingsWarnings`;
  - it is read on each load event like the other settings;
  - the default is on.
- **Tests:** the pure parts get doctest unit tests in the `SkyrimRunnerFormat` library: the
  layout parser and seqlock read, the freshness rule, the drive decision, mph to SpeedMult per
  gait (sprint and sneak included, so a sprint at 5 mph gives 5 mph), and the config parse.

### Docs and version

- **Version:** mod 0.3.0, in CMakeLists.txt and vcpkg.json.
- **`mod/README.md`:**
  - what the belt now does;
  - `belt_drives` in "Optional game settings";
  - that the character stops when the belt stops;
  - that nothing is sent to the treadmill.

## Verifying on the first headset run

The owner installs 0.3.0, starts the belt, and runs. Then read `SkyrimRunner.log` and
`helper.log` for:
- the block found;
- driving started when the belt started, and stopped when it stopped and when it went stale;
- the actual speed near target at steady belt speeds;
- `autoMove` holding.

If the character didn't move, the log shows whether the flag was overridden, and the fallback
(stick injection) becomes the next design. If the speed is off by a steady factor, correct the
base speed constant.

## Left to the builder

- The shared-memory layout and its name.
- The poll period.
- The speed step that re-queues a task.
- The SpeedMult clamp.
- How the speed recompute is forced.
- Where the base speeds come from (runtime or constants), and how the gait is read (sprinting
  and sneaking flags on the player).
- The exact log wording.
- Splitting the work into plan tasks.
