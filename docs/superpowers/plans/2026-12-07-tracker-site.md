# Run tracker, part 1: site support for tracked runs. Implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The site accepts tracked runs uploaded by the helper and shows them. Each one shows:
- the real path on the paper map;
- crossed-swords fight markers;
- a details panel with height profile, fights, in-game miles and story miles;
- its numbers in the totals.

**Architecture:** A new upload endpoint takes TrackedRunUpload v1 with an upload key. The server converts game coordinates to map pixels with a calibration built from the towns' map-marker positions, which are read offline from the game's own data files. It derives everything the UI needs and stores two things:
- a light summary in the existing `runs` hash;
- the heavy track and treadmill series in a separate details store, loaded only for the selected run.

**Tech Stack:** Next.js 16, React 19, TypeScript, Vitest (`TZ=America/Los_Angeles`), Leaflet/react-leaflet, Upstash Redis or a file store, Python 3.13 for the offline extraction script.

**Spec:** `docs/superpowers/specs/2026-12-07-in-game-run-tracker-design.md`. **Formats:** `docs/superpowers/plans/2026-12-07-tracker-formats.md` (binding for §4).

## Global Constraints

- Work on `main`. Do not commit or push unless Ryan asks in this session. Where a task would commit, end it with the suite green instead.
- No new npm dependencies. The small linear algebra for the calibration is written here.
- Manual runs and the run form behave exactly as today. Existing tests stay green.
- The upload key is `UPLOAD_TOKEN` (≥32 chars) in env only, compared in constant time, and never logged or returned.
- Game units: 112,640 units = 1 mi and 21.333 units = 1 ft (formats doc).
- Copy rules (match the existing site): plain words, sentence case, "story miles" and "in-game miles" exactly.
- Public GET `/api/runs` stays light. A tracked run's summary includes its simplified pixel path and fight markers, but never the raw track or series.

## Review Focus

1. **The same run ID re-uploaded after Ryan edited its color or notes.** His edits are kept and the treadmill numbers are replaced (Task 6 test).
2. **A run that never touched the map** (all interior, or the game closed). It's stored and listed as "Off the map", with no line and no crash, and it still counts in the distance and time totals (Tasks 3 and 7 tests).
3. **A path that crosses a road at right angles.** It is not dragged onto the road. Only stretches that follow a road snap to it (Task 3 test).
4. **Oversized or hostile uploads:**
   - a 3-hour run fits under the limits;
   - anything over 30,000 points or 2 MB is refused with 413;
   - non-numeric or out-of-range points are refused with 400 (Tasks 1 and 6 tests).
5. **Old manual runs mixed with tracked runs** in stats, the map and the list. Manual-run numbers are unchanged, and tracked runs add their own (Task 7 test).

---

### Task 1: Tracked types, validation and a sample upload

**Files:**
- Create: `lib/tracked-types.ts`, `lib/tracked-validation.ts`, `lib/tracked-validation.test.ts`, `fixtures/tracked-run.sample.json`
- Modify: `lib/types.ts` (extend `Run`)

**Interfaces:**
- Produces:
  - `TrackedRunUpload` (exactly formats §4).
  - `TrackPoint = [number, number, number, number]`.
  - `UploadFight = { startSec, endSec, x, y, z, onMap: boolean, kills, hits }`.
  - `validateTrackedUpload(input: unknown): { ok: true; value: TrackedRunUpload } | { ok: false; errors: Record<string, string> }`.
  - `UPLOAD_LIMITS = { trackPoints: 30000, seriesLength: 30000, fights: 500, bodyBytes: 2_000_000 }`.
  - `Run` gains `kind?: "manual" | "tracked"` (absent means manual) and `tracked?: TrackedInfo` (defined in Task 3). Add the type now with fields filled in by Task 3.

- [ ] **Step 1: Write the fixture.**
  - `fixtures/tracked-run.sample.json`: a valid 10-minute upload.
  - Two track pieces, about 300 points, near Whiterun's marker coordinates from Task 2. Until Task 2 exists, use `x≈19000..21000, y≈-10000..-7000`.
  - One fight with `onMap: true`.
  - A 120-value series at `stepSec` 5.
- [ ] **Step 2: Write failing tests in `lib/tracked-validation.test.ts`:**
  - `accepts the sample upload`: `validateTrackedUpload(sample).ok === true`.
  - `rejects a wrong version`: `{...sample, v: 2}`, errors include `v`.
  - `rejects bad dates and times`: `date: "2026-13-01"` gives `errors.date`; `startedAt` after `endedAt` gives `errors.endedAt`.
  - `rejects out-of-range numbers`:
    - `distanceMi: 0` gives `errors.distanceMi`;
    - `inclinePct: 16` gives `errors.inclinePct`;
    - `durationSec: 1.5` gives `errors.durationSec`;
    - `climbFt: -1` gives `errors.climbFt`.
  - `rejects malformed track points`: a point `[0, "x", 1, 2]`, `[0, 1, 2]`, or a decreasing `tSec` gives `errors.track`.
  - `rejects series of unequal length or wrong step`: `errors.series`.
  - `rejects too many points`: 30,001 points gives `errors.track === "Too many points"`.
  - `drops unknown fields`: an `extra: 1` field is absent from `value`.
- [ ] **Step 3: Run** `npx vitest run lib/tracked-validation.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 4: Implement** `lib/tracked-types.ts` and `lib/tracked-validation.ts`. Mirror the style of `lib/run-validation.ts`. Optional `calories`/`avgHr` follow the same ranges as manual runs.
- [ ] **Step 5: Run** the test file again. Expected: PASS. Then run `npm test`. Expected: all green.

### Task 2: Map-marker positions from the game files

**Files:**
- Create: `scripts/extract_map_markers.py`, `lib/game-markers.json`, `lib/game-markers.test.ts`

**Ruling (plan-level):** the spec has the game plugin dump marker positions. This plan reads the same data offline from the game's `.esm` files instead. That gives the same coordinates with no VR session, which follows the spec's constraint that VR time is for the plugin only. The plugin plan therefore has no calibration dump. Cost if this is wrong: the plugin plan gains a small dump task.

**Interfaces:**
- Produces: `lib/game-markers.json`, which is `{ "markers": { "<placeId>": [x, y, z] }, "source": "<file list>", "allNamed": [{"name": str, "x": int, "y": int}] }`. It covers every place in `lib/places.json`, plus all other named Tamriel map markers, which are kept for analysis.

How the script works:
- It reads `Skyrim.esm`, `Update.esm`, `Dawnguard.esm`, `HearthFires.esm`, `Dragonborn.esm` and `SkyrimVR.esm`, in that order, from `--data`. Later files override earlier ones for the same form ID.
- It walks `WRLD` 0x3C (Tamriel) groups, including zlib-compressed records (flag 0x00040000: a uint32 size, then a zlib stream).
- It keeps `REFR` records whose `NAME` is 0x00000010 (MapMarker) and that carry an `XMRK` subrecord. Each yields its `DATA` position and its `FULL` name.
- Names: the files are localized, so `FULL` is a uint32 ID into `Strings\<plugin>_ENGLISH.STRINGS`. The STRINGS format is: count u32, size u32, `count` × (id u32, offset u32), then NUL-terminated strings at `8 + 8*count + offset`.
- Places are matched by exact name against `lib/places.json`.

Usage: `python -I scripts/extract_map_markers.py --data "X:/Program Files (x86)/Steam/steamapps/common/SkyrimVR/Data" --out lib/game-markers.json`

- [ ] **Step 1: Write failing tests in `lib/game-markers.test.ts`:**
  - `has a marker for every place`: every `PLACES` id is in `markers`.
  - `markers are inside Tamriel`: all |x|, |y| < 300000.
  - `places sit in the right order on the map`:
    - Solitude's y > Whiterun's y (north is +y in game);
    - Windhelm's x > Whiterun's x;
    - Markarth's x < Whiterun's x.
- [ ] **Step 2: Run** `npx vitest run lib/game-markers.test.ts`. Expected: FAIL (file missing).
- [ ] **Step 3: Implement the script.** Then run it. Expected output: `15/15 places matched`, and a count of all named markers (several hundred).
- [ ] **Step 4: Run** the test again. Expected: PASS.
- [ ] **Step 5: Add** a "Re-extracting map markers" note to README's re-tracing section.

### Task 3: Game-to-map transform and path processing

**Files:**
- Create: `lib/game-map.ts`, `lib/game-map.test.ts`, `lib/track.ts`, `lib/track.test.ts`
- Modify: `lib/tracked-types.ts` (`TrackedInfo`)

**Interfaces:**
- Consumes:
  - Task 2's `markers`;
  - `PLACES` (icon centers `x`,`y` in map px);
  - `ROAD_NETWORK`;
  - `milesPerPixel()` from `lib/skyrim-miles.ts`.
- Produces (`lib/game-map.ts`):
  - `fitGameToMap(pairs: { game: [number, number]; px: [number, number] }[]): (x: number, y: number) => [number, number]`. This is an affine least-squares fit plus a thin-plate spline on the residuals, exact at the control points.
  - `gameToMap(x, y): [number, number]`, built once from markers and places.
- Produces (`lib/track.ts`):
  - `piecesToPixels(track: TrackPoint[][]): [number, number][][]`.
  - `snapToRoads(piece: [number, number][], net: RoadNetwork, tolPx = 8, minRun = 3): [number, number][]`. Points within `tolPx` of a road polyline, in runs of at least `minRun` consecutive points, are projected onto it. Others are untouched.
  - `simplify(piece: [number, number][], tolPx = 1): [number, number][]` (Douglas–Peucker).
  - `townsPassed(pieces: [number, number][][]): string[]`. A place counts when a point falls inside its icon `box` expanded by 6 px. Returns ids in order of first passing, with no consecutive repeats.
  - `inGameMiles(track: TrackPoint[][]): number`. Sum of 3D segment lengths ÷ 112,640, within pieces only.
  - `storyMiles(pieces: [number, number][][]): number`. Pixel length × `milesPerPixel()`.
  - `skyrimClimbFt(track: TrackPoint[][]): number`. z smoothed with a 5-sample moving average, then the sum of positive dz ÷ 21.333.
  - `heightProfile(track: TrackPoint[][], maxPoints = 300): { tSec: number; ft: number }[]`.
  - `deriveTrackedInfo(u: TrackedRunUpload): TrackedInfo`.
- `TrackedInfo`:
  - `startedAt`, `endedAt`, `climbFt`, `skyrimClimbFt`, `inGameMi`, `storyMi`;
  - `pathPx: [number, number][][]` (snapped, then simplified, rounded to 0.1 px);
  - `fights: { startSec, endSec, px: [number, number] | null, kills, hits }[]`;
  - `fightSec`, `kills`, `hits`.

- [ ] **Step 1: Write failing tests in `lib/game-map.test.ts`:**
  - `recovers an exact affine map`: points generated by a known affine map → `fitGameToMap` reproduces 10 other points within 1e-6.
  - `is exact at the control points`: for each place, `gameToMap(markers[id])` lands within 0.5 px of the place's `x`,`y`.
  - `stays on the image for Tamriel markers`: every `allNamed` marker maps inside [-200, 2248] × [-200, 1736].
- [ ] **Step 2: Write failing tests in `lib/track.test.ts`:**
  - `snaps a stretch that follows a road`: a road edge's own points offset by 4 px perpendicular snap back within 0.01 px.
  - `does not snap a road crossing`: a straight line crossing a road at 90° keeps every point within 0.01 px of its original.
  - `simplify keeps ends and drops collinear points`.
  - `townsPassed lists towns in order without repeats`: a path through Riverwood's box, then Whiterun's box twice, gives `["riverwood","whiterun"]`.
  - `inGameMiles of 112,640 units in x is 1.0`.
  - `skyrimClimbFt ignores descent`: up 2133 units then down 2133 gives ≈100 ft (±2).
  - `off-map run derives empty path and no towns`: an upload with `track: []` gives `pathPx: []`, `inGameMi: 0`, `storyMi: 0`, and stops `[]`.
  - `fight off the map has no marker`: `onMap: false` gives `px: null`.
- [ ] **Step 3: Run** `npx vitest run lib/game-map.test.ts lib/track.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** both modules.
  - Fit: solve least squares for the affine part via the normal equations (3×3). Then solve the TPS system (n+3) for x and y residuals with Gaussian elimination and kernel `r² log r`.
  - Snap: project onto the nearest segment among all edges' polylines.
- [ ] **Step 5: Run** both test files. Expected: PASS. Then run `npm test`. Expected: all green.

### Task 4: Story miles vs in-game miles check

**Files:**
- Create: `lib/miles-ratio.ts`, `lib/miles-ratio.test.ts`

**Interfaces:**
- Produces: `storyVsGame(): { pairs: { a: string; b: string; storyMi: number; gameMi: number; ratio: number }[]; meanRatio: number; cv: number }`. It uses the fan's 36 pairs (`CAPITAL_ROAD_MILES`).
  - `gameMi` = the road path between the two capitals (`shortestPath`) converted back to game units. A segment's length in game units is `|Δpx| × local units-per-px` (the inverse transform's scale at its midpoint, from a numerical Jacobian of `gameToMap`) ÷ 112,640.

- [ ] **Step 1: Write failing tests:**
  - 36 pairs, every `gameMi > 0`;
  - `meanRatio > 1` (story miles are bigger);
  - `cv` is a finite number.
- [ ] **Step 2: Run** `npx vitest run lib/miles-ratio.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS. Record `meanRatio` and `cv` in the ledger: they are a finding to report to Ryan (is one ratio consistent across Skyrim?).

### Task 5: Details storage

**Files:**
- Modify: `lib/server/run-store.ts`, `lib/server/run-store-file.ts`, `lib/server/run-store-redis.ts`, `lib/server/run-store.test.ts`

**Interfaces:**
- Produces:
  - `RunStore` gains `getDetail(id: string): Promise<TrackedDetail | null>` and `putDetail(id: string, d: TrackedDetail): Promise<void>`.
  - `remove(id)` also deletes the detail.
  - `TrackedDetail = { track: TrackPoint[][]; series: TrackedRunUpload["series"]; fights: UploadFight[]; heightProfile: {tSec:number; ft:number}[] }`.
  - Redis: hash `run-details`, field = id.
  - File store: `<dir of RUNS_FILE>/run-details/<id>.json`.

- [ ] **Step 1: Write failing file-store tests:**
  - `putDetail then getDetail round-trips`;
  - `getDetail of unknown id is null`;
  - `remove deletes the detail too`.
- [ ] **Step 2: Run** `npx vitest run lib/server/run-store.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** both stores.
- [ ] **Step 4: Run.** Expected: PASS.

### Task 6: Upload, detail and tracked-edit endpoints

**Files:**
- Create: `app/api/tracked-runs/[id]/route.ts`, `app/api/runs/[id]/detail/route.ts`
- Modify: `lib/server/auth.ts` (+ test), `app/api/runs/[id]/route.ts`, `app/api/api.test.ts`, `.env.example`

**Interfaces:**
- Consumes: `validateTrackedUpload`, `deriveTrackedInfo`, the store detail methods.
- Produces:
  - `checkUploadKey(authHeader: string | null, expected: string | undefined): "ok" | "bad" | "unconfigured"`. Expects `Bearer <key>`; an expected key under 32 chars gives `"unconfigured"`.
  - `PUT /api/tracked-runs/:id` (formats §4). It stores a `Run` with:
    - `kind: "tracked"`, `stops = townsPassed`, and the upload's date, duration, distance, incline, calories and avgHr;
    - `tracked = deriveTrackedInfo(...)`;
    - `color` and `notes` kept from the existing run, otherwise the next color;
    - `createdAt` kept, otherwise now.
    It also stores the detail.
  - `GET /api/runs/:id/detail`, public: 200 with `TrackedDetail`, or 404.
  - `PUT /api/runs/:id` on a tracked run accepts only `{ notes?, color? }`: same validation rules as manual runs for those two fields, owner only.

- [ ] **Step 1: Write failing tests.**
  - `auth.test.ts`: `checkUploadKey` returns:
    - ok for the right key;
    - bad for a wrong key, a missing header, or a non-Bearer header;
    - unconfigured for an expected key under 32 chars or undefined.
  - `api.test.ts`, with the existing harness and file store in a temp dir:
    - no or wrong key gives 401;
    - unconfigured gives 500 "Upload not configured";
    - an invalid body gives 400 with errors;
    - an id that isn't a UUID gives 400;
    - a body over `UPLOAD_LIMITS.bodyBytes` gives 413 (check `content-length` and the actual text length);
    - the sample upload gives 200, then `GET /api/runs` lists it with `kind: "tracked"` and no `track` or `series` keys;
    - **re-upload keeps the owner's edits:** owner PUT `{color, notes}`, then re-upload the same id with `distanceMi` changed. The color and notes stay, and the distance updates;
    - detail GET gives 200 for tracked, 404 for unknown;
    - owner PUT on a tracked run with `{stops: [...]}` leaves stops unchanged and only applies notes/color;
    - DELETE removes the run and its detail (detail GET then gives 404).
- [ ] **Step 2: Run** `npx vitest run app/api/api.test.ts lib/server/auth.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Add `UPLOAD_TOKEN=` with a generate-it comment to `.env.example`.
- [ ] **Step 4: Run.** Expected: PASS. Then run `npm test`. Expected: all green.

### Task 7: Stats include tracked runs and fights

**Files:**
- Modify: `lib/stats.ts`, `lib/stats.test.ts`, `components/sidebar/StatsPanel.tsx`

**Interfaces:**
- Produces: `Summary` gains `inGameMi: number`, `fights: number`, `fightSec: number`, `kills: number`. `skyrimMi` stays the story-miles total.
  - For tracked runs: `skyrimMi += tracked.storyMi` and `inGameMi += tracked.inGameMi`.
  - Holds visited: the capitals in `stops`.
  - Manual runs: unchanged.
  - `weeklyMiles`: unchanged (it already uses `distanceMi`).

- [ ] **Step 1: Write failing tests:**
  - `mixes manual and tracked runs`: one manual run (Whiterun→Riverwood) and one tracked run (`stops ["dragon-bridge","solitude"]`, `storyMi 12`, `inGameMi 0.6`, 2 fights, 300 s, 3 kills). Distance and time add up, `skyrimMi` = the manual route's miles + 12, `inGameMi` = 0.6, `holdsVisited` = 2, fights 2, `fightSec` 300, kills 3.
  - `an off-map tracked run counts distance only`.
- [ ] **Step 2: Run** `npx vitest run lib/stats.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** StatsPanel shows these tiles in the existing style, all in one grid:
  - "Story miles" (renamed from "Skyrim miles"), "In-game miles";
  - "Fights", "Fight time", "Kills".
- [ ] **Step 4: Run.** Expected: PASS.

### Task 8: Tracked runs on the map

**Files:**
- Create: `components/map/FightMarkers.tsx`, `public/icons/crossed-swords.svg`
- Modify: `components/map/types.ts`, `components/map/RunRoute.tsx`, `components/map/SkyrimMapInner.tsx`, `lib/page-view.ts`, `lib/page-view.test.ts`

**Interfaces:**
- Produces:
  - `MapRun` becomes `{ id; color; emphasis; lines: [number, number][][]; fights: { px: [number, number]; label: string }[] }`. Manual runs give `lines = [route.points]` and `fights = []`. Tracked runs give `lines = tracked.pathPx` and fights with a non-null `px`.
  - `label` reads like "Fight · 1:42 · 2 kills · 9 hits".
  - `RunRoute` takes `lines` and draws each piece with today's halo and core style.
  - `FightMarkers` renders a Leaflet `Marker` with a `divIcon` holding the SVG (~22 px). It sits in the icon pane above routes. A tooltip shows `label`, opening on hover or tap. Opacity follows the run's emphasis.
- The SVG: two crossed swords drawn as simple paths in dark ink (#2b1d0e) with a gold (#c9a84c) outline, matching the map's ink-and-gold look. It is original line art, not taken from the game.

- [ ] **Step 1: Write failing tests in `page-view.test.ts`:**
  - `manual run maps to one line`;
  - `tracked run maps to its pieces and fight markers`;
  - `off-map fights are left out`;
  - `emphasis rules unchanged for mixed runs`.
- [ ] **Step 2: Run** `npx vitest run lib/page-view.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `focusRoute` (fitting the map to the selected run) also works for tracked runs, using the bounds of all `pathPx` points.
- [ ] **Step 4: Run** the tests, then `npx tsc --noEmit` and `npm run lint`. Expected: clean.

### Task 9: Run list, details panel and height profile

**Files:**
- Create: `components/sidebar/RunDetails.tsx`, `components/sidebar/HeightProfile.tsx`, `hooks/useRunDetail.ts`
- Modify: `components/sidebar/RunList.tsx`, `app/page.tsx`, `components/forms/RunForm.tsx`

**Interfaces:**
- Consumes: `GET /api/runs/:id/detail`; `TrackedInfo` on the run.
- Produces:
  - **RunList:** tracked runs show their towns (`stopNames`), "Wilderness" when they have towns but none passed, or "Off the map" when `pathPx` is empty. A small "Tracked" tag sits next to the date. Edit and delete stay owner-only.
  - **RunDetails** is shown under the selected run when the run is tracked:
    - tiles: distance, time, pace, average speed, average incline, real feet climbed, calories and heart rate (if present), in-game miles, story miles, Skyrim feet climbed;
    - "Fights": count, fight time, kills, hits, plus one line per fight;
    - `HeightProfile`: a small SVG area chart of `heightProfile` (Skyrim feet over minutes). Follow the dataviz skill: thin 2 px line, recessive axes, a hover crosshair with a tooltip, single series so no legend, title "Height".
  - **Editing a tracked run** opens `RunForm` in a notes-and-color-only mode, with every other field hidden. It saves through the existing `updateRun`.

- [ ] **Step 1: Write failing tests:**
  - Add `trackedListLabel(run): string` to `lib/page-view.ts`, with tests for towns, "Wilderness" and "Off the map".
  - Add `fightLine(f): string` with a test for its format.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the components and wire them into `app/page.tsx`.
- [ ] **Step 4: Run** `npm test`, `npx tsc --noEmit` and `npm run lint`. Expected: clean.

### Task 10: End-to-end check and docs

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Start a production server.** Build with `next build`, then `next start -p 3100` with a test `UPLOAD_TOKEN` and `RUNS_FILE` in the scratchpad. Ryan's own dev server on :3000 stays untouched.
- [ ] **Step 2: Upload the fixture.** `curl -X PUT` it with the token. Expected: 200 with the id. Repeat it. Expected: still one run.
- [ ] **Step 3: Check it in a browser** (CDP, desktop and phone sizes):
  - the path is drawn near Whiterun and the swords marker appears;
  - selecting the run shows the details panel and height profile;
  - stats include it.
  Take screenshots and look at them.
- [ ] **Step 4: Update the README:** add a tracked-runs section covering `UPLOAD_TOKEN`, the endpoint, and how to re-extract markers.
- [ ] **Step 5: Run** `npm test`, lint, `tsc` and build. Expected: all clean.
