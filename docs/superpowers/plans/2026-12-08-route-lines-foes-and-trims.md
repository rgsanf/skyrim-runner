# Route Lines, Enemy Types and Trims Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Route lines keep to printed roads only where the runner followed one and are free and smooth elsewhere; fights list the enemies killed; fights without kills disappear; heart rate and in-game miles are gone.

**Architecture:** The site derives everything it shows from the stored upload (`deriveTrackedInfo`), so the line matcher, fight filter, foe display and removals are site changes that an owner-only redraw applies to old runs. Enemy names start in the plugin's `kill` session line, are grouped per fight by the helper (`foes`), and are shown by the site.

**Tech Stack:** Next.js 16 / TypeScript / vitest (site); Python 3 / pytest (helper); C++23 SKSE VR plugin with its own test runner, built by `mod/build-mod.ps1`.

**Spec:** docs/superpowers/specs/2026-12-08-route-lines-foes-and-trims-design.md

## Global Constraints

- Treadmill Bluetooth stays read-only: scan, connect, subscribe, disconnect only; `mod/helper/tests/test_read_only.py` must pass.
- An upload from the 0.1.0 helper (with `avgHr`, unnamed kills, fights with 0 kills) is still accepted (HTTP 200) and displays correctly; `avgHr` is dropped, never rejected.
- Invalid `foes` data never rejects an upload: bad entries are dropped and the fight is kept.
- Format version numbers stay `1` (session `start` line `v`, upload `v`); `n` and `foes` are optional.
- Kill name: the victim's actor base full name, UTF-8, at most 64 bytes cut on a character boundary, JSON-escaped, omitted when empty; no fallback to race or editor ID.
- Plugin: no new address-library lookups (`RELOCATION_ID`, `REL::ID`, `REL::Relocation`, RTTI casts such as `skyrim_cast` or `As<>` to a non-form type); sinks never throw or log; no file I/O on the game thread.
- Foe text: last word pluralised (count 1 stays singular); unnamed remainder shown as "N unnamed"; no foe text when nothing in that fight or run is named.
- Only fights with `kills ≥ 1` are shown or counted (markers, list, fight count, fight time, kills, hits); the stored detail keeps every uploaded fight.
- No personal details or user paths in committed files; commits are path-limited, on `main`, with no `Co-authored-by` or other trailers; do not push.
- Do not launch Skyrim or Vortex, do not run `next dev`, and leave port 3000 alone.

## Review Focus

1. A 0.1.0-helper upload (`avgHr` set, kills unnamed, some 0-kill fights) is accepted and shows the right fights and no heart rate. Pinned in Task 1 and Task 2.
2. Leaving a road at a right angle (the Whiterun case) draws no stub; following a road about 15 px to one side draws on the road with no back-and-forth. Pinned in Task 3.
3. Hostile names (`"`, `\`, newline, emoji, 200 characters, `<b>`) don't break the session line, the upload or the page. React escapes text, so it must never render as HTML. Pinned in Tasks 2, 5 and 6.
4. A non-ASCII name longer than 64 bytes is cut on a character boundary and still parses in the helper and validates on the site. Pinned in Tasks 5 and 6.
5. Redraw keeps notes and colour, and skips a tracked run with no stored detail while redrawing the rest. Pinned in Task 4.

---

### Task 1: Site — remove heart rate and in-game miles

**Files:**
- Modify: `lib/types.ts` (`avgHr` off `RunInput` and `Run`), `lib/run-validation.ts` + test, `lib/run-form.ts` + test, `components/forms/RunForm.tsx` ("Avg HR" field), `components/sidebar/RunDetails.tsx` ("Heart rate" and "In-game miles" tiles), `lib/tracked-types.ts` (`avgHr` off `TrackedRunUpload`, `inGameMi` off `TrackedInfo`), `lib/tracked-validation.ts` + test, `lib/server/tracked-derive.ts`, `lib/track.ts` (`inGameMiles` and `inGameMi`) + test, `lib/stats.ts` (`inGameMi`) + test, `components/sidebar/StatsPanel.tsx` ("In-game miles" tile), `lib/page-view.test.ts`, `app/api/api.test.ts` if it references either, `README.md` ("Story miles vs in-game miles" paragraph reworded to describe story miles alone; any heart-rate mention).
- Leave: `lib/miles-ratio.ts` (internal story-miles calibration).

**Interfaces:**
- Produces: `Run`, `RunInput`, `TrackedRunUpload` without `avgHr`; `TrackedInfo` and `Summary` without `inGameMi`. Later tasks build on these types.

- [ ] **Step 1: Write the failing tests:**
  - `validateRunInput` (or the module's equivalent) on `{ ...good, avgHr: 148 }` is valid, and its value has no `avgHr` key. Replace the old "avgHr 400 is an error" case.
  - The tracked-upload validator on the sample fixture plus `avgHr: 78` is valid, and its value has no `avgHr`.
  - `buildTrackedRun(uploadWithAvgHr, kept).run` has no `avgHr`.
  - `uploadFromStored({ ...storedRun, avgHr: 78 }, detail)` has no `avgHr`.
  - `deriveTrackedInfo(sample)` has no `inGameMi` key.
  - `summarize(runs)` has no `inGameMi` key.
  - The form state and `formToInput` have no `avgHr`.
- [ ] **Step 2:** `npx vitest run lib app` — the new cases fail.
- [ ] **Step 3: Implement** the removals listed under Files.
- [ ] **Step 4:** `npm test`, `npx tsc --noEmit`, `npx eslint .` — all clean. `git grep -n -i -E "avgHr|heart|bpm|inGameMi|in-game mi" -- lib components app hooks README.md` returns nothing.
- [ ] **Step 5: Commit** (path-limited).

### Task 2: Site — fights need a kill; enemy types

**Files:**
- Create: `lib/foes.ts`, `lib/foes.test.ts`
- Modify: `lib/tracked-types.ts`, `lib/tracked-validation.ts` + test, `lib/track.ts` (`deriveTrackedInfo`) + test, `lib/page-view.ts` (`fightSummary`, `fightLabel`, `fightLine`) + test, `components/sidebar/RunDetails.tsx` (run total line under the Fights summary)

**Interfaces:**
- Produces:
  - `export interface Foe { name: string; n: number }` in `lib/tracked-types.ts`.
  - `UploadFight.foes?: Foe[]`, and `TrackedInfo["fights"][number].foes?: Foe[]`.
  - In `lib/foes.ts`:
    - `pluralize(name: string, n: number): string`;
    - `foeText(foes: Foe[] | undefined, kills: number): string | null`;
    - `runFoes(fights: { foes?: Foe[]; kills: number }[]): { foes: Foe[]; kills: number }`. Merges by name and sorts by count, most first, then by name.

- [ ] **Step 1: Write the failing tests:**
  - **Plurals:** `pluralize("Wolf",2) === "Wolves"`, `pluralize("Ice Wolf",3) === "Ice Wolves"`, `pluralize("Frost Troll",2) === "Frost Trolls"`, `pluralize("Hagraven Witch",2) === "Hagraven Witches"`, `pluralize("Fox",2) === "Foxes"`, `pluralize("Draugr",4) === "Draugr"`, `pluralize("Forsworn",2) === "Forsworn"`, `pluralize("Bandit Chief",2) === "Bandit Chiefs"`, `pluralize("Wolf",1) === "Wolf"`.
  - **foeText:**
    - `foeText([{name:"Wolf",n:2},{name:"Frost Troll",n:1}], 4) === "2 Wolves · 1 Frost Troll · 1 unnamed"`;
    - `foeText(undefined, 3) === null`;
    - `foeText([], 2) === null`.
  - **runFoes** merges two fights' Wolves into one count.
  - **Validation:**
    - an upload fight with `foes: [{name:"Wolf",n:2}]` and `kills: 2` keeps `foes`;
    - a `foes` entry with `n: 0`, a name of 65 characters, a non-string name, more than 50 entries, or a total above `kills` makes the upload valid with that fight's `foes` dropped (not an error);
    - a name `"<b>x</b>"` is kept as text.
  - **Derive:**
    - from fights `[{kills:0,hits:0}, {kills:2,hits:5,foes:[…]}, {kills:0,hits:3}]`, `deriveTrackedInfo` gives `fights.length === 1`, `kills === 2`, `hits === 5`, and `fightSec` equal to that fight's span, and carries its `foes`;
    - a 0.1.0-style upload (no `foes`, `avgHr` set) still derives.
  - **Page view:** `fightLine` of a fight with foes reads `"At 3:27 · 0:05 · 1 Wolf · 2 hits"`; without foes it keeps `"… · 1 kill · 2 hits"`.
- [ ] **Step 2:** `npx vitest run lib` — failures.
- [ ] **Step 3: Implement.**
  - **Plural rules** for the last word:
    - invariant list (`Draugr`, `Falmer`, `Forsworn`, `Thalmor`, `Dremora`, `Elk`, `Deer`, `Sheep`, and others the builder judges right);
    - `-f` → `-ves` for `Wolf`/`Werewolf`/`Elf`;
    - `-s`/`-x`/`-ch`/`-sh` → `+es`;
    - consonant + `y` → `-ies`;
    - else `+s`.
  - **RunDetails** shows `foeText(runFoes(t.fights).foes, t.kills)` as its own line when it isn't null.
  - **Validation** sanitises `foes` (it never rejects the upload for them) and sorts them.
- [ ] **Step 4:** `npm test`, `npx tsc --noEmit`, `npx eslint .` clean.
- [ ] **Step 5: Commit** (path-limited).

### Task 3: Site — route lines that keep to roads only where followed

**Files:**
- Create: `lib/road-match.ts`, `lib/road-match.test.ts`, `fixtures/tracked-run-2026-12-08.json` (copied from the plan workspace file `fixture-run.json`: `{ track, fights }` only)
- Modify: `lib/track.ts` (`deriveTrackedInfo` uses the matcher; `snapToRoads` and its now-unused helpers removed; `fightPx` uses the matcher's per-point positions), `lib/track.test.ts`

**Interfaces:**
- Consumes: `TrackPoint`, `UploadFight` (`lib/tracked-types.ts`); `gameToMap` (`lib/game-map.ts`); `ROAD_NETWORK` (`lib/road-network.ts`); `RoadNetwork` (`lib/types.ts`); `simplify`, `storyMiles` and `townsPassed` stay in `lib/track.ts`.
- Produces: `export function matchPiece(piece: TrackPoint[], fights: { startSec: number; endSec: number }[], net?: RoadNetwork): { line: [number, number][]; pointPx: [number, number][] }`.
  - `line` is the drawn polyline in map px, before Douglas–Peucker.
  - `pointPx[i]` is the drawn-frame position of `piece[i]`; points inside a fight's window map to the fight-start position.

- [ ] **Step 1: Write the failing tests** in `lib/road-match.test.ts` (synthetic pieces built in map px and turned into game units through a local inverse of `gameToMap`, or with a test-only network passed as `net`; times 1 s apart):
  - **Along a road:** a walk along an edge, offset 15 px to one side, gives a line whose points all lie within 1 px of that edge, with progress along the edge never going backwards by more than 0.5 px.
  - **Leaving a road:** walk 40 px along a road, then 80 px straight away from it. The line ends at least 60 px from any road. No line point lies on the road more than 10 px beyond where the walk left it.
  - **Off-road loop:** a circle of radius 30 px at least 100 px from every road stays within 3 px of the Gaussian-smoothed input.
  - **No stray lines:** no line segment is longer than `max(longest input step, longest segment of any road polyline) + 1` px.
  - **No spurs:** there is no out-and-back spur (the line returns within 2.5 px of an earlier point, within 45 px of travel, after going more than 4 px away).
  - **Speed:** a 30,000-point piece along a road derives in under 2000 ms (log the time).
  - **Regression:** `deriveTrackedInfo` on the 2026-12-08 fixture (wrapped in a minimal valid upload) has no spurs and no stray segments. Every fight marker is within 3 px of `pathPx`. At least half of the drawn length is within 2 px of a road.
- [ ] **Step 2:** `npx vitest run lib/road-match.test.ts` — failures (module missing).
- [ ] **Step 3: Implement** `matchPiece` as the spec's section 1, steps 1–6, with its starting numbers:
  - candidates within 45 px; σ 15;
  - heading penalty `3·(1−|cos θ|)` over ±8 px of travel; off-road score at 25 px;
  - road↔road `−|road − straight|/8`; switch −6;
  - off-road smoothing σ 1.5 samples (±4); 5-point end shift;
  - spur trim at 2.5 / 45 / 4 px; Chaikin ×3.

  Precompute node-to-node road distances once per `RoadNetwork` (WeakMap). `deriveTrackedInfo` then:
  - builds `pathPx` from `simplify(line, 0.5)`, rounded to 0.1;
  - takes `storyMi` from `line`, and towns from `pathPx`;
  - places fight markers from `pointPx` (the point nearest the fight start in time, within 5 s, projected onto `pathPx`), keeping today's fallback.

  Tune the numbers only if a test demands it, and report any change. The prototype in `.superpowers/prototypes/route-lines/` (Python, with a README) shows the approved behaviour; port the behaviour, not the code.
- [ ] **Step 4:** `npm test`, `npx tsc --noEmit`, `npx eslint .`, `npx next build` — all clean.
- [ ] **Step 5: Commit** (path-limited).

### Task 4: Site — "Redraw tracked runs" for the owner

**Files:**
- Create: `lib/redraw.ts`, `lib/redraw.test.ts`
- Modify: `components/sidebar/OwnerSignIn.tsx` (or a new `components/sidebar/RedrawButton.tsx` rendered beside it when signed in), `hooks/useRuns.ts` (a `reload()` if none exists), `app/page.tsx` (wiring), `app/api/api.test.ts` (redraw keeps notes and colour), `README.md` (one line on the button)

**Interfaces:**
- Consumes: `POST /api/tracked-runs/rederive` → `{ updated: number; skipped: string[] }` (owner cookie; 401 otherwise).
- Produces: `export async function redrawTrackedRuns(fetchImpl?: typeof fetch): Promise<{ updated: number; skipped: number }>`. It throws an `Error` whose message is user-readable on a non-2xx response.

- [ ] **Step 1: Write the failing tests:**
  - **Fake fetch:**
    - 200 `{updated:2,skipped:["x"]}` resolves to `{updated:2,skipped:1}`;
    - 401 rejects with "Sign in again to redraw runs";
    - a network error rejects.
  - **API:** a rederive on a store with a tracked run that has `notes` and a custom `color` keeps both. A tracked run without a detail is skipped while the others are redrawn. Extend the existing `describe("rederive")`.
- [ ] **Step 2:** `npx vitest run lib/redraw.test.ts app/api/api.test.ts` — failures.
- [ ] **Step 3: Implement.**
  - The button reads "Redraw tracked runs", shows "Redrawing…" while busy, and is disabled.
  - Afterwards it shows "Redrew N runs" (plus "M skipped" when any were), then reloads the runs.
  - On failure it shows the error text.
  - It is visible only when signed in as owner.
- [ ] **Step 4:** `npm test`, `npx tsc --noEmit`, `npx eslint .`, `npx next build` clean.
- [ ] **Step 5: Commit** (path-limited).

### Task 5: Helper — kill names into fight `foes`; no heart rate

**Files:**
- Modify:
  - `mod/helper/srhelper/gamelog.py` (kills carry an optional name);
  - `mod/helper/srhelper/join.py` (`_fights` adds `foes`; no `avgHr`);
  - `mod/helper/srhelper/belt.py` (no heart-rate collection; `FinishedRun` without `avg_hr`);
  - `mod/helper/srhelper/ftms.py` (`TreadmillReading` without `hr`; still steps over the heart-rate bytes);
  - `mod/helper/srhelper/checkpoint.py` (old checkpoints with `avg_hr` still load);
  - their tests under `mod/helper/tests/`;
  - `docs/superpowers/plans/2026-12-07-tracker-formats.md` (`kill` line `n`; upload fight `foes`; no `avgHr` in the upload).

**Interfaces:**
- Consumes: the session `kill` line `{"k":"kill","t":<ms>,"n":"<name>"}` (`n` optional) from Task 6.
- Produces: each upload fight may carry `"foes": [{"name": str, "n": int}]`, most first, then by name. The key is omitted when the fight has no named kills. The upload has no `avgHr`.

- [ ] **Step 1: Write the failing tests:**
  - **Parsing names:**
    - `n` of `"Wolf"` is kept;
    - a missing `n`, a non-string `n`, an empty or blank `n`, or an `n` longer than 64 characters gives an unnamed kill;
    - a name with quotes, a backslash, a newline and an emoji round-trips unchanged through the upload JSON.
  - **Building foes:**
    - a fight with kills Wolf, Wolf, Frost Troll and one unnamed gives `kills 4` and `foes [{"name":"Wolf","n":2},{"name":"Frost Troll","n":1}]`;
    - a fight with only unnamed kills has no `foes` key;
    - each kill counts in exactly one fight.
  - **No heart rate:** an upload built from readings that carry heart-rate bytes has no `avgHr`.
  - **Old checkpoints:** a checkpoint written with `avg_hr` still loads.
  - **Bytes:** FTMS packets with the heart-rate flag still parse the fields after it correctly.
  - `test_read_only.py` unchanged and passing.
- [ ] **Step 2:** `python -m pytest -q` from `mod/helper` — the new tests fail.
- [ ] **Step 3: Implement.** Keep the kill-time list's sorting safe when two kills share a time; sort by time only.
- [ ] **Step 4:** Full helper suite green; update the formats doc.
- [ ] **Step 5: Commit** (path-limited to `mod/helper` and the formats doc).

### Task 6: Plugin — names on kill lines; mod 0.2.0

**Files:**
- Modify:
  - `mod/plugin/src/Format.h/.cpp` (`KillLine`);
  - `mod/plugin/src/SessionWriter.h/.cpp` (a kill entry carries its name in a fixed-size buffer, with no heap allocation inside the queue lock);
  - `mod/plugin/src/Events.cpp` (read the name);
  - `mod/plugin/tests/FormatTests.cpp` and `WriterTests.cpp`;
  - `mod/plugin/CMakeLists.txt` and `mod/plugin/vcpkg.json` (version 0.2.0);
  - `mod/README.md` (zip name `SkyrimRunner-0.2.0.zip`; the kill line's name).

**Interfaces:**
- Produces:
  - `std::string KillLine(std::int64_t tMs, std::string_view name)`, which gives `{"k":"kill","t":<ms>,"n":"<escaped>"}`, or `{"k":"kill","t":<ms>}` when the name is empty after cutting.
  - `void SessionWriter::PushKill(std::int64_t tMs, std::string_view name) noexcept`.
- **Name source** in the death sink:
  - the victim as `RE::Actor` (a form-type check, not RTTI);
  - its base `RE::TESNPC`;
  - `static_cast<const RE::TESFullName*>(npc)->fullName.c_str()` (a compile-time cast).

  Any other route must meet the no-new-lookup constraint.

- [ ] **Step 1: Write the failing tests:**
  - **KillLine content:** `KillLine(5,"Wolf") == R"({"k":"kill","t":5,"n":"Wolf"})"`; `KillLine(5,"") == R"({"k":"kill","t":5})"`.
  - **Escaping:** quotes, backslash, newline and control characters are JSON-escaped.
  - **Cutting:** a 200-byte ASCII name is cut to 64 bytes. A name of 2-byte and 4-byte UTF-8 characters that crosses byte 64 is cut before the partial character, and the result is valid UTF-8. Invalid UTF-8 input never produces invalid output (replace or drop bad bytes).
  - **Writer:** a pushed kill with a name writes that line, and a full queue still drops oldest-first as before.
- [ ] **Step 2:** Run the plugin tests (as `mod/build-mod.ps1` does) — failures.
- [ ] **Step 3: Implement**, version 0.2.0. Confirm that the diff adds no `RELOCATION_ID`, `REL::`, `skyrim_cast` or `As<>` to a non-form type.
- [ ] **Step 4:** `pwsh mod/build-mod.ps1` (or `powershell -File`) — the plugin tests pass, the helper self-test passes, and it writes `mod/dist/SkyrimRunner-0.2.0.zip`. List the zip's two entries.
- [ ] **Step 5: Commit** (path-limited to `mod/plugin` and `mod/README.md`; the zip is git-ignored).

## After the tasks (owner, with Claude)

1. Push `main` (ask the owner first); Vercel deploys.
2. Owner signs in, clicks "Redraw tracked runs"; check the 2026-12-08 run on the live site.
3. Owner removes 0.1.0 in Vortex and installs `mod\dist\SkyrimRunner-0.2.0.zip`; next run, Claude reads the logs and checks foe names on the site.
