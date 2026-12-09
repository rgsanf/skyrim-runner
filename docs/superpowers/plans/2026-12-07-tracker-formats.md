# Run tracker: shared formats (v1)

How the pieces talk to each other. These definitions are shared by the three tracker plans:
- site: `2026-12-07-tracker-site.md`
- helper: `2026-12-07-tracker-helper.md`
- game plugin: `2026-12-07-tracker-game-plugin.md`

Change this file first, and every plan that reads the changed part, before changing a format in code.

All tracker files live under **`TRACKER_DIR` = the Windows known Documents folder (`FOLDERID_Documents`, which OneDrive may redirect) + `\My Games\Skyrim VR\SKSE\SkyrimRunner\`**.

The plugin passes `--dir <TRACKER_DIR>` when it launches the helper, so both sides agree.

## 1. Game session file: plugin writes, helper reads

- **Location:** `TRACKER_DIR\sessions\<UTC start, YYYYMMDDTHHMMSSZ>.jsonl`. There is one file per game launch.
- **Encoding:** UTF-8, one JSON object per line, `\n` line endings.
- **Writing:** append-only, flushed at least every 2 s.
- **Reading:** the last line may be cut off after a crash, so readers skip any line that doesn't parse.
- **Clock:** `t` is Unix epoch milliseconds from the system clock. The plugin and the helper run on the same PC, so they share it.

| `k` | Fields | When |
|---|---|---|
| `start` | `t`, `v` (=1), `plugin` (version string) | First line |
| `s` | `t`, `ws`, `x`, `y`, `z`, `f` | A sample every 1000 ms (±100). Positions are integer game units. `ws` is the worldspace form ID in decimal, or 0 inside an interior cell. |
| `kill` | `t`, `n` (optional) | The player killed an actor. `n` is the victim's name as the game shows it ("Wolf", "Frost Troll"), at most 64 bytes of UTF-8 cut on a character boundary; left out when the game gives no name. Plugin 0.1.0 never sends it. |
| `hit` | `t` | The player hit an actor other than themselves (melee, ranged or spell). |
| `load` | `t` | A loading screen opened (fast travel, doors, carriages). |
| `end` | `t` | Clean game exit. It is missing after a crash. |

Sample flags `f` (bitmask):

| Bit | Meaning |
|---|---|
| 1 | PAUSED: the game is paused (menu or console) |
| 2 | LOADING: the loading menu is open |
| 4 | MOUNTED |
| 8 | SITTING: furniture or carriage (sit/sleep state not normal) |
| 16 | DEAD |
| 32 | COMBAT: the player is in combat |

**On-map worldspaces** (`ON_MAP_WS`): Tamriel **60** (0x3C) and the five walled-city worldspaces, which are child worldspaces using Tamriel's coordinates: **92445** (0x1691D), **93108** (0x16BB4), **93553** (0x16D71), **107119** (0x1A26F), **229087** (0x37EDF). Only samples whose `ws` is in `ON_MAP_WS` are drawn on the paper map. (Found during site Task 2: the capitals' map markers live in these city worldspaces.)

The helper deletes session files older than 30 days.

Example:
```
{"k":"start","t":1765130531000,"v":1,"plugin":"0.2.0"}
{"k":"s","t":1765130532000,"ws":60,"x":19784,"y":-8123,"z":-2510,"f":0}
{"k":"s","t":1765130533001,"ws":60,"x":19821,"y":-7930,"z":-2504,"f":32}
{"k":"hit","t":1765130533500}
{"k":"kill","t":1765130540210,"n":"Wolf"}
{"k":"load","t":1765130601000}
```

## 2. Status file: helper writes, plugin reads

`TRACKER_DIR\status.json` contains `{"v":1,"seq":<int>,"text":"<≤80 chars>"}`.

- **Helper:** writes it atomically (a temp file, then rename).
- **Plugin:** reads `seq` once at game start and doesn't show that message. It then polls every 2 s and shows `text` as a HUD notification whenever `seq` goes up.

Message text, exactly:

| Event | Text |
|---|---|
| Treadmill connected | `Skyrim Runner: treadmill connected` |
| Run started (belt started) | `Skyrim Runner: run started` |
| Run uploaded | `Skyrim Runner: run saved, {mi} mi` ({mi} to 2 decimals) |
| Run saved, upload pending | `Skyrim Runner: run saved, will post when online` |
| On foot ≥120 s in game, no treadmill | `Skyrim Runner: treadmill not connected, not recording` |
| Connection lost mid-run (>10 s) | `Skyrim Runner: treadmill disconnected` |
| No upload key | `Skyrim Runner: set the upload key in config.ini` |
| Site said 400/401/413 | `Skyrim Runner: site rejected the run, see helper.log` |

## 3. Helper config and files

`TRACKER_DIR\config.ini`. The helper creates it with these values if it's missing:
```
[site]
url = https://skyrim-runner.vercel.app
upload_key =

[treadmill]
name_prefix = HZ_
```

`url` is a placeholder for Ryan's real Vercel address, which he sets once.

Optional, read only by the game plugin, in a `[game]` section. The helper neither writes nor reads any of these keys.
- `god_mode = off` turns off the plugin's god mode. It's on when the section or key is missing.
- `volume_boost = <1..8>` sets how much the plugin amplifies Skyrim's audio (1 = no boost). It's 4 when missing or unreadable, and values outside 1..8 are clamped.
- `belt_drives = off` stops the belt from moving the character. It's on when the section or key is missing.
- `belt_speed_scale = <0.5..3>` is how many times the belt's speed the character moves, in Skyrim's unit (70 units per metre). It's 1.5 when missing or unreadable, and values outside 0.5..3 are clamped.
- `belt_speed_test = on` turns on the blind speed test: while the belt drives, the speed scale changes every 40 s of driving to the next letter, A to F and round again, each letter one of 1.25x to 2.5x in a per-session shuffled order, shown on screen and logged with its value; `belt_speed_scale` is set aside. It's off when missing or anything but on, true, 1 or yes.

Other files:
- `outbox\<id>.json`: runs not yet accepted by the site.
- `outbox\rejected\`: runs the site refused.
- `open-run.json`: a checkpoint of the run in progress, written atomically on every pause and every 60 s while a run is open, and deleted once the run is in `outbox\` (or `rejected\`). If the helper stopped early, the next launch uploads it like a normal run end. A malformed one is moved to `outbox\rejected\open-run.<time>.json`.
- `helper.log`: rotating, 1 MB × 3 files. If it can't be opened there, the helper logs to `%LOCALAPPDATA%\SkyrimRunner\helper.log` instead.

## 4. Upload API: helper calls, site implements

```
PUT {url}/api/tracked-runs/{id}
Authorization: Bearer {upload_key}
Content-Type: application/json
```

`id` is a lowercase UUID v4 chosen by the helper when the run starts, and kept in `open-run.json` with the run. A retry reuses it, so the call is idempotent. Body, **TrackedRunUpload v1**:

```jsonc
{
  "v": 1,
  "date": "2026-12-07",                 // local calendar date at belt start
  "startedAt": "2026-12-07T18:02:11Z",  // belt start, UTC, whole seconds
  "endedAt": "2026-12-07T18:41:30Z",    // last moment the belt was moving
  "durationSec": 1830,                  // belt-moving time, integer 1..86400
  "distanceMi": 2.54,                   // treadmill distance, (0, 100]
  "inclinePct": 3.1,                    // time-weighted average while moving, 0..15
  "climbFt": 412,                       // real feet climbed: sum of distance × incline, ≥ 0
  "calories": 310,                      // optional integer 0..10000
      // no heart rate: an "avgHr" from a 0.1.0 helper is accepted and dropped
  "series": { "stepSec": 5, "speedMph": [5.0, 5.0], "inclinePct": [0, 0.5] },
      // one value per 5 s from startedAt; speed 0 while paused; equal lengths
  "track": [[[0, 19784, -8123, -2510], [1, 19821, -7930, -2504]]],
      // pieces of on-map samples (ws in ON_MAP_WS, not paused/loading/mounted/sitting/dead);
      // each point [tSec from startedAt, x, y, z], all integers, tSec non-decreasing
  "fights": [{ "startSec": 600, "endSec": 702, "x": 19821, "y": -7930, "z": -2504,
               "onMap": true, "kills": 3, "hits": 9,
               "foes": [{ "name": "Wolf", "n": 2 }] }]
      // foes (optional): the fight's named kills, most first then by name; left out when no
      // kill is named, so kills minus the foes' n are unnamed (here 1)
}
```

Also enforced by the site:
- `series` values: `speedMph` 0..30 and `inclinePct` 0..15.
- Each fight's `endSec` ≥ `startSec`.
- A fight's `foes`: at most 50 entries, each a `name` of 1..64 characters (UTF-16 units) and a
  whole `n` ≥ 1, adding up to no more than the fight's `kills`. A `foes` list breaking any of
  these is dropped (the run is still accepted, its kills unnamed).
- Only fights with at least one kill are shown or counted; the stored detail keeps them all.

Limits:
- total track points ≤ 30,000
- `series` arrays ≤ 30,000
- fights ≤ 500
- request body ≤ 2 MB

Responses:

| Status | Body | Meaning |
|---|---|---|
| 200 | `{ "id": ... }` | Created, or replaced (owner's color, notes and createdAt are kept) |
| 400 | `{ "errors": { field: message } }` | Invalid, don't retry |
| 401 | `{ "error": "Bad upload key" }` | Don't retry until the key changes |
| 413 | `{ "error": "Run too large" }` | Don't retry |
| 500 | `{ "error": "Upload not configured" }` | The server's `UPLOAD_TOKEN` is missing or under 32 characters. Retry later. |
| 503 | `{ "error": "Database not configured" }` | Retry later |

Game units: **1 unit = 0.5625 inch** (≈1.428 cm), so **112,640 units = 1 mile** and **21.333 units = 1 foot**.

## 5. Belt share: helper writes, plugin reads

The belt's speed, so the plugin can drive the character (`2026-12-08-belt-drives-character.md`). It's a named shared-memory block, not a file, so nothing is written to the (possibly OneDrive-synced) tracker folder every second.

- **Name:** `Local\SkyrimRunnerBelt`. Either side may create it (Python `mmap.mmap(-1, 32, tagname=...)`; Win32 `OpenFileMappingW`), and it lives while either holds it.
- **Size:** 32 bytes, little-endian:

| Offset | Type | Value |
|---|---|---|
| 0 | u32 | magic `0x544C4542` (the bytes `BELT`) |
| 4 | u32 | version 1 |
| 8 | u32 | seq: odd while a write is under way, even when it's done, +2 per write |
| 12 | f32 | belt speed in mph (0 to 30) |
| 16 | u32 | moving: 0 or 1 |
| 20–31 | | zero |

- **Helper:** writes on every treadmill reading (about every 0.66 s while the belt moves): the reading's speed, or the last known speed when the reading has none, and moving = speed > 0. It writes speed 0 and moving 0 when the link drops and when it shuts down. A helper started while the block still exists carries on from its seq.
- **Plugin:** reads it every 250 ms. A read is used only if the magic and version match, the seq is even and the same before and after reading the fields, and the values are in range. The belt counts as moving only while the seq has changed within the last 2 s, by the plugin's own clock. The first seq it sees is a baseline and doesn't count, so an old block from an earlier helper never drives the character.
