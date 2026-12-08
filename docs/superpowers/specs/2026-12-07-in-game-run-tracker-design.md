# In-game run tracker — design

Date: 2026-12-07. Status: approved by Ryan 2026-12-07.
Builds on: `docs/superpowers/specs/2026-12-05-skyrim-runner-design.md` (the Skyrim Runner site).

## Intent

Ryan runs on a treadmill while playing Skyrim VR. Today he logs each run by hand on the site as a
list of towns. He wants to **open Skyrim, run, and have everything recorded and posted on its own**:
the path he actually ran in the game, drawn on the paper map, plus the real distance, speed and
incline from the treadmill. No per-run setup, no editing afterwards. In his words: "I basically just
want to open skyrim and everything be handled automatically… I just want it robust and error free."

## Goals

- **Zero steps per run.** After a one-time install, Ryan launches Skyrim VR, runs, and the run appears
  on the public site. He never starts a program, pairs a device, or fills a form.
- **Real numbers from the treadmill**: speed, incline, distance, time (and calories and heart rate
  when the treadmill sends them), read live over Bluetooth.
- **The real in-game path**: drawn on the paper map as the line he ran, with the towns he passed
  listed as stops, a height profile, feet climbed in Skyrim, and "Skyrim miles" shown two ways:
  measured in-game distance, and the existing story-scale miles.
- **Fights are part of the run.** When enemies are near, Ryan pauses the belt, steps off, and swings
  a hand weight as his sword. Each fight is recorded: when, how long, where (marked on the map with
  a crossed-swords icon), enemies killed and hits landed. Fight time is shown apart from running time.
- **Robust**: never crashes or slows the game, never loses a run silently, never posts a run twice.

## Non-goals

- Controlling the treadmill in any way (e.g. raising the incline on in-game hills). See anti-goals.
- Flat Skyrim SE/AE, other games, other treadmills, other users.
- Drawing interiors, dungeons, or worldspaces that are not on the paper map (Solstheim, Blackreach,
  Soul Cairn, etc.).
- Horseback, carriage and fast-travel movement on the map.
- Replacing manual logging: the existing hand-entered runs and the run form stay as they are.
- Estimated runs. Ryan only plays Skyrim VR to run, and a run starts when the belt starts. With no
  treadmill data there is no run (see "No treadmill" below). Nothing is ever made up from in-game
  movement alone.
- Counting swings/reps or recording which weight is used (offered, not chosen).

## Anti-goals (failures even if it "works")

- **Anything that writes to the treadmill.** Read and subscribe only. The Fitness Machine Control
  Point (0x2AD9) and every other writable characteristic are never written; no firmware/DFU
  services are touched. Ryan: "don't brick my treadmill". Someone is running on it.
- A game crash, stutter, or save corruption caused by the plugin.
- A run lost without a trace, or the same run posted twice.
- Ryan having to do something per run, or to notice and fix things after a run.
- The upload secret ending up in git or in the public site.

## What we know (verified 2026-12-07)

**Game install** (`X:\Program Files (x86)\Steam\steamapps\common\SkyrimVR`, mods via Vortex):
Skyrim VR 1.4.15 (final, never updated), SKSE VR 2.0.12 loading fine, Address Library for VR
(`Data/SKSE/Plugins/version-1-4-15-0.csv`), VRIK, SkyUI, SkyrimVRESL. Save/SKSE logs live in
`Documents/My Games/Skyrim VR/`.

**Treadmill**: Horizon 7.0 AT-05. Its data side advertises over Bluetooth LE as
`HZ_7.0AT-05/-25_1C2D` (the `…SPK…` device in Windows Settings is only its speaker and is
irrelevant). It needs no Windows pairing: a program scans and connects directly. It exposes the
standard Fitness Machine Service (FTMS, 0x1826):
- Features: average speed, total distance, inclination, pace, expended energy, heart rate, METs,
  elapsed time, remaining time, power.
- Speed 0.5–12.0 mph (0.8–19.31 km/h, step 0.16 km/h); incline 0–15% (step 0.1%).
- Treadmill Data (0x2ACD) notifies about once a second. Messages alternate between field sets
  (e.g. flags 0x04EE with distance and energy, 0x0448 / 0x0048 with speed, incline and elapsed
  time), so a reading can be absent from any single message.
- Verified working from this PC with Python 3.13 + `bleak` 3.1.0 (WinRT backend), read-only.
  Probe script: scratchpad `ftms_probe.py` (to be moved into the repo as a dev tool).

**PC**: Windows 11, Qualcomm FastConnect 7800 Bluetooth, Visual Studio 2022 with C++ tools,
Windows SDK 10.0.26100, CMake (VS 2019 Build Tools), Python 3.13. No .NET SDK.

**Site**: Next.js on Vercel, Upstash Redis, owner-only writes via an HMAC session cookie. Runs are
`{date, stops[], durationSec, distanceMi, inclinePct?, calories?, avgHr?, notes?, color}`; stops
must be ≥2 road-connected places. Map is the 2048×1536 paper map in Leaflet `CRS.Simple`. Story-scale
"Skyrim miles" come from a miles-per-map-pixel factor fitted to a fan's 36 capital-to-capital road
distances (`lib/skyrim-miles.ts`).

## Approaches considered

1. **Game plugin + PC helper (chosen).** A C++ SKSE plugin records game positions to a file. A
   separate helper program reads the treadmill, joins the two by time, and uploads. The plugin
   launches the helper when the game starts, so Ryan does nothing.
   Trade: two pieces to build and install, but Bluetooth problems can't crash the game, a run
   survives a game crash, and the helper can be built and tested against the real treadmill
   without VR.
2. **Everything inside the game plugin.** One DLL does tracking, Bluetooth and upload. Fewer pieces,
   but Bluetooth and network code run inside the game (a bug can crash it), the treadmill is only
   recorded while the game is open, and nearly all testing needs Ryan in VR.
3. **Plugin + a website tab using Web Bluetooth.** Nothing extra to install, but a browser tab must
   stay open during a VR session and joining it with game positions needs an upload step: not
   zero-touch.

Ryan asked for whichever is least effort per run and most robust; (1) is the builder's pick on
those grounds, with the plugin auto-launching the helper.
A Papyrus-script mod was ruled out for the game side: it needs the Creation Kit and an .esp, and
can't write a log file cleanly.

## Decided

### Game plugin (C++, SKSE VR)

- A single SKSE VR plugin DLL (CommonLibVR or CommonLibSSE-NG with VR support; builder's choice),
  no .esp.
- Samples the player every ~1 s: wall-clock UTC timestamp, worldspace, interior or not, position
  x/y/z in game units, **in combat or not**, and flags for anything that should break or pause the
  drawn line: a menu or pause open, a loading screen, mounted, in a vehicle, dead.
- Records combat events with timestamps: **enemies killed by the player** and **hits the player
  lands on other actors** (melee hits from VR swings included).
- Detects fast travel, carriages, and any teleport/load (load-screen events plus a jump in position
  that can't be walked) as a **break** in the line.
- Only exterior Tamriel worldspace positions are drawn; everything else is recorded as "off map".
- Writes samples to an append-only session file under `Documents/My Games/Skyrim VR/SKSE/SkyrimRunner/`,
  flushed often enough that a game crash loses at most a few seconds. File I/O happens off the game
  thread. The plugin does no Bluetooth and no network.
- On start, launches the helper if it isn't already running.
- **God mode** (added 2026-12-07 at Ryan's request: "There is nothing worse than dying mid run to
  bandits and having to start from the start… playing the game for the running, not health
  management"): whenever a save is loaded or a new game starts, the plugin makes sure god mode is
  on, the same state as the console's `tgm`. On by default; `god_mode = off` under `[game]` in
  `config.ini` turns it off. Fights are still tracked (hits and kills still happen).
- **Volume boost** (added 2026-12-08 at Ryan's request: the game's audio "is definitely not loud
  enough, and can stand being 3, 4, or 5x louder"; the treadmill's noise is part of why): the plugin
  amplifies Skyrim's own audio past the menu's 100% cap. The default is 4x, and `volume_boost = <1..8>`
  under `[game]` in `config.ini` changes it (1 = off). Loud peaks must not crackle, so use a limiter
  or equivalent. Skyrim only, with no system installs. Ryan chose this over a system-wide booster
  (Equalizer APO), which stays the fallback if Skyrim can't be amplified cleanly.
- **Calibration dump**: once (and on request), writes the world positions of the map markers for
  every place in `lib/places.json` (and any other named markers useful as control points) so the
  site can map game coordinates onto the paper map.
- Shows short in-game notifications (top-left HUD messages) read from a status file the helper
  writes, so Ryan can see it is working without taking off the headset: "Treadmill connected",
  "Run saved: 3.2 mi", and the warnings under "No treadmill" below.
  *(Wording is the builder's call. If HUD messages prove fragile in VR, keep only the warnings.)*

### Helper (PC, starts with the game)

- Python with `bleak`, packaged into one self-contained `.exe` (e.g. PyInstaller) so it doesn't
  depend on the system Python. Single instance; no window (tray icon optional).
- Finds and connects to the treadmill on its own, reconnects whenever the console wakes, and only
  ever reads and subscribes (see anti-goals; enforced in code: no write calls exist).
- **Run boundaries come from the belt:** a run starts when the belt starts moving. Ryan often opens
  Skyrim first and starts the treadmill later; game time before the belt starts is not part of the
  run. A stop of ≤5 minutes is a pause (not counted in running time). After 5 minutes stopped, or
  the console going to sleep, the run ends, **except while the game reports combat**: a fight keeps
  the run open however long it lasts, and the 5 minutes count from the end of the fight.
- If the helper connects after the belt started, or the connection drops and comes back mid-run,
  it uses the treadmill's own elapsed-time and distance counters so nothing in between is lost.
- **No treadmill:** no run is ever created without treadmill data. If the game shows on-foot
  movement for ~2 minutes while the treadmill isn't connected, the headset shows "Treadmill not
  connected: not recording", so Ryan can wake the console. If the connection drops mid-run and stays down,
  he's told the same, and the run keeps whatever the treadmill's counters show on reconnect. If
  it never comes back, the run is posted as it stood at the drop.
- **Fights:** a fight is a period the game reports the player in combat. Each fight is stored with
  start, end, map position (where it started), enemies killed and hits landed. Combat blips that
  are very short with no hits are ignored (threshold is the builder's call). Fights count whether
  the belt was paused or not.
- Per-second treadmill series: speed, incline, distance, calories, heart rate when present.
  Totals: distance from the treadmill's distance counter (falling back to integrated speed),
  moving time, average speed, average incline, real feet climbed (Σ distance × incline).
- **Joins** the treadmill series with the game samples by timestamp (same PC clock). Time in menus,
  interiors or other off-map states still counts toward distance and time; it just leaves a gap
  in the line. Fast travel splits the line into pieces.
- **Upload**: posts the finished run to the site with a per-run ID chosen by the helper, so a retry
  can never create a duplicate. If offline or the site errors, the run stays in a local outbox and
  is retried (next launch at the latest). Nothing is deleted locally until the site confirms.
- Keeps running after the game closes until any open run has ended and been uploaded, then exits.
- Writes a small rolling log for troubleshooting.

### Website

- **A new kind of run: tracked.** It keeps the existing fields (date, durationSec, distanceMi,
  inclinePct as the average, calories, avgHr, notes, color) and adds the in-game track (pieces of
  timestamped x/y/z in game units), the treadmill series, and the fights. Stops = the towns the
  path passed through, in order; tracked runs may have fewer than two. Existing manual runs are
  unchanged.
- **Upload auth**: a long random upload token, set as `UPLOAD_TOKEN` in Vercel and in the helper's
  config, sent as a bearer token. It may only create or replace runs by ID through the tracked-run
  endpoint; the owner cookie still controls editing and deleting. Comparison is constant-time.
- **Game → map conversion** happens on the site (so better calibration redraws old runs): a fitted
  transform from the calibration dump's marker positions to the places' map pixels. The paper map
  is hand-drawn, so a plain affine fit may not be enough. **Acceptance:** where Ryan ran on a road,
  the drawn line sits on the printed road (within ~6 map pixels at the default view). Using the
  traced road network to snap road stretches is allowed. Method is the builder's call.
- **Map**: tracked runs draw their real path (gaps and breaks as above) in the run's color, with the
  same newest/selected/dimmed behaviour as today. Each fight gets a **crossed-swords marker** at
  its spot, with its time, kills and hits on hover/tap. The icon is drawn for this site (an SVG
  in the map's ink-and-gold style), not cut from the game's UI.
- **Run details** for a tracked run: real distance, running time, pace, average speed, average
  incline, real feet climbed, calories and heart rate if present, towns passed, **fights** (count,
  total fight time, kills, hits, and a short list of each fight), a **height profile** (Skyrim
  feet over the run), and Skyrim miles two ways, labelled **in-game miles** (measured path length
  in game units; 1 unit ≈ 1.428 cm) and **story miles** (existing fan-scale factor applied to the path).
- **Stats**: totals and miles per week include tracked runs (real distance). "Holds visited" counts
  the towns passed. Totals also show fights, fight time and kills.
- **Story vs in-game miles**: once the calibration dump exists, compare the fan's 36 distances with
  the in-game road distances to see whether one ratio holds across Skyrim. If it does, story miles
  can later be derived from in-game miles (Ryan expects it to be consistent).
- Performance: the public run list must stay light; full tracks and series load per run.
  Each stored run stays well under Upstash's request limits (downsample/round as needed).

### Install and one-time setup

- One mod archive Ryan installs through Vortex: the plugin DLL, the helper `.exe`, and a config file
  with the site URL and upload token. Build scripts live in this repo (e.g. `mod/`), and Ryan doesn't
  run them per run.
- One-time: set `UPLOAD_TOKEN` in Vercel and in the config, and launch the game once so the
  calibration dump is written. The Vercel site (Upstash + env vars) must be live for automatic posting.
  Until then, runs wait in the outbox.

## Constraints

- Skyrim VR 1.4.15 + SKSE VR 2.0.12 + Address Library for VR only. Must coexist with VRIK, SkyUI,
  SkyrimVRESL.
- Treadmill access is read/subscribe only (see anti-goals).
- Repo work happens on `main`. `.env`, the helper config with the token, and local run data stay out of git.
- Ryan's VR time is the scarcest test resource: plan so the helper, joining logic and site are fully
  testable without VR (recorded treadmill sessions, synthetic game sample files), and VR sessions
  are only needed for the plugin itself.

## Left to the builder

- CommonLibVR vs CommonLibSSE-NG; CMake/vcpkg layout; how the plugin detects menus, loading and
  fast travel; sampling rate within ~0.5–2 s.
- Session file format and folder layout; helper packaging tool; tray icon or not; log rotation.
- Exact pause/end detection details beyond the 5-minute and combat rules; the combat-blip threshold.
- How the treadmill connection is held: nothing else connects to the treadmill, so the helper may
  connect as soon as it sees the treadmill and hold the connection for the whole session.
- The game→map transform method (within the acceptance above) and road snapping.
- Storage layout for tracks/series in Redis and the API shape, within the auth and size rules above.
- Labels and layout of the new run details, in keeping with the current site.
