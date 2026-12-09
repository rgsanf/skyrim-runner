# Smoother route lines, enemy types, and trims — design

**Date:** 2026-12-08. Follows the first full headset run (Markarth → Riverwood → Whiterun, 1.71 mi,
12 kills), which worked end to end. The owner's feedback on that run is what this design answers.

## Why

The owner looked at the first tracked run on the live site and asked for five changes:

1. **Route lines are janky.** The recorded game path is smooth; the jank comes from the site's
   road snapping (`snapToRoads` in `lib/track.ts`). It decides road-or-not one point at a time, so
   neighbouring points flip between "on the printed road" and "where you really were" (about 16 map
   px apart on average), which draws triangles, spikes and stubs. The owner also runs off-road at
   times ("run up a mountain and have to bail by a non-road path"), and those stretches must show.
2. **Enemy types per fight and per run**, e.g. "2 Frost Trolls, 4 Wolves, 2 Imperial Soldiers".
3. **A stop with no kills is not a fight.** Tonight's run listed 11 fights, 4 of them with no kills.
4. **Remove heart rate everywhere** — the treadmill's grip sensor is too inconsistent.
5. **Remove in-game miles everywhere.**

## Goals

- The route line sits on the printed roads where the runner followed a road, follows the runner's
  real path (smoothed) where they left it, and has no spikes, stubs, triangles or long stray
  segments. Existing runs can be redrawn with the new line.
- Each fight lists who was killed, and each run totals it, using the names the game shows.
- Only fights with at least one kill appear anywhere (map markers, fight list, counts, fight time).
- No heart rate and no in-game miles are shown, entered, stored on new runs, or uploaded.

## Non-goals

- Re-tracing the paper map's roads or adding roads.
- Names for kills on runs recorded before the new mod build (those kills stay unnamed).
- Enemy breakdowns in the all-runs stats panel (only per run and per fight).

## Anti-goals

- A line that looks tidy but lies about where the runner went: an off-road bail must not be pulled
  onto a road, and a road stretch must not wander off it.
- Losing a run or rejecting an upload because of the new optional data (an older helper still sends
  `avgHr` and unnamed kills; both must keep uploading).

## Approaches considered (route lines)

Shown to the owner as side-by-side renders of tonight's run.

- **(a) Roads, then free — chosen.** Decide road-or-off-road over whole stretches with a hidden
  Markov model (Viterbi) over road positions plus an "off-road" state; draw road stretches along the
  printed road geometry, off-road stretches as the smoothed real path.
- **(b) Real path only.** No snapping: one smooth line where the game says the runner went. Simple
  and honest, but it sits ~16 px off the printed roads and crosses lakes and rivers on the art
  (tonight it cut across Lake Ilinalta's shore and the river at Riverwood). Rejected by the owner.
- **(c) Keep per-point snapping and smooth the result.** Rounds the triangles into loops rather than
  removing them. Dropped before showing.

A first render of (a) still had stubs; the owner approved (a) with the fixes below, whose render
removed them ("Build it", with tuning to continue on tests and later runs).

## Decided details

### 1. Route lines (site, `lib/track.ts`)

Replaces `snapToRoads` in `deriveTrackedInfo`. Per track piece (pieces already break at loads and
jumps), in map pixels (`gameToMap`), with each point's time:

1. **Fight stillness.** Points strictly inside any uploaded fight's time window (all fights, with or
   without kills) are dropped, so the line holds at the fight's start instead of scribbling.
2. **Candidates.** For each point, the nearest position on each road edge within 45 px.
3. **Scores.** Road candidate: Gaussian on distance (σ 15 px), minus a heading penalty
   `3 × (1 − |cos θ|)` where θ is the angle between the road there and the runner's heading over a
   window of ±8 px of travel (no penalty while standing). Off-road: the Gaussian's value at 25 px.
   Road→road step: `−|road distance − straight distance| / 8`, road distance via the road network
   (`lib/routing.ts` / `ROAD_NETWORK`). Road↔off-road step: −6. Off-road→off-road: 0.
4. **Viterbi** picks the best sequence for the piece.
5. **Geometry.** A road stretch follows the road polylines between consecutive matched positions
   (through junctions by the shortest road path). An off-road stretch is the real path, Gaussian
   smoothed (σ 1.5 samples, ±4), shifted so it starts exactly where the road stretch before it ended
   and ends exactly where the next one starts, the shift fading over 5 points.
6. **Clean-up.** Remove out-and-back spurs (the line returns within 2.5 px of an earlier point
   within 45 px of travel after going more than 4 px away); round corners (Chaikin, 3 passes);
   simplify for storage (Douglas–Peucker, ≤ 0.5 px).

The numbers are the starting values from the approved render; the builder may tune them, with the
tests below as the bar. Story miles and towns passed are computed from the new line. Fight markers
sit on the drawn line at the fight's start (nearest drawn point to the matched position of the
sample nearest the start time, as today).

**Tests that pin it** (synthetic tracks plus one real run): a walk along a road 15 px to one side
lands on the road with no back-and-forth; walking straight away from a road leaves it within a short
distance and leaves no stub; an off-road loop stays close to the smoothed real path; no drawn
segment is longer than the longest gap in the input (catches stray lines); no out-and-back spur
survives; a regression fixture made from tonight's run (track and fights only — no date, times of
day, calories or heart rate) draws without spurs or stray lines.

**Existing runs.** An owner-only **"Redraw tracked runs"** button (shown when signed in) calls the
existing `POST /api/tracked-runs/rederive`, so old runs get the new line, the fight filter and the
removals. The stored detail already holds everything the new line needs: every track point carries
its time (`TrackPoint = [tSec, x, y, z]`) and every uploaded fight its `startSec`/`endSec`. Rederive
already keeps the owner's edits (`KeptFields`: id, color, createdAt, notes); the title is the derived
list of towns, so no confirm step is needed.

**Cost.** Road distances between the network's nodes (38 nodes, 48 edges) are computed once per
process; a point has a handful of road candidates within 45 px, so a step is at most a few dozen
pair scores. Bar: deriving one run at the upload limit (30,000 track points) takes under 2 s on a
dev machine, so the redraw of every run fits a Vercel function. *(Claude's call.)*

**Fixture.** Claude extracts tonight's run from the helper's local archive into a committed test
fixture: the track (times relative to the run start) and the fights only.

### 2. Enemy types (plugin → helper → site)

- **Plugin.** A `kill` session line gains an optional `n`: the victim's name as the game shows it,
  taken from the victim's actor base full name (e.g. "Wolf", "Frost Troll", "Imperial Soldier",
  "Bandit Marauder"). UTF-8, JSON-escaped, cut to at most 64 bytes on a character boundary, omitted
  when empty (no fallback to race or editor ID: only names the game shows). Read in the death-event sink (game thread) from data already in memory — no new
  address-library lookups; if one turns out to be needed it must be verified in the VR address list
  like every other one. Version 0.2.0 (zip `SkyrimRunner-0.2.0.zip`).
- **Helper.** Reads `n` with each kill (missing → unnamed). Each uploaded fight gains an optional
  `foes: [{ "name": string, "n": int }]` for its named kills, most first, then by name. Unnamed
  kills still count in `kills` but have no `foes` entry.
- **Site.** `foes` is optional in the upload (validated: names 1–64 chars, counts ≥ 1, total ≤ the
  fight's kills, at most 50 entries) and kept in the stored detail and the derived fights.
  - Run details, Fights section: a line totalling the run, e.g. "4 Wolves · 2 Frost Trolls ·
    1 Imperial Soldier".
  - Each fight line and map-marker tooltip names its foes, e.g. "At 12:05 · 2 Wolves · 11 hits".
  - Unnamed kills (older runs, or a victim with no name) show as a remainder, e.g. "2 Wolves ·
    1 unnamed"; when no kill in the run (or fight) is named, the foe text is left out and the plain
    kill count shows as today. *(Claude's call.)*
  - Plurals: the last word is pluralised by English rules (Troll→Trolls, Wolf→Wolves, Witch→
    Witches), with a small invariant list for Skyrim names (Draugr, Falmer, Forsworn, Thalmor,
    Dremora, Elk, Deer, …). A count of 1 keeps the singular.
- Formats doc (`docs/superpowers/plans/2026-12-07-tracker-formats.md`) gets `n` on the kill line and
  `foes` on upload fights; version numbers stay at 1 (both fields optional).

### 3. Fights need a kill (site)

`deriveTrackedInfo` keeps only fights with `kills ≥ 1` in `TrackedInfo.fights`, and `fightSec`,
`kills` and `hits` total those fights. The stored detail keeps every uploaded fight (the raw record),
and they still drive the "fight stillness" step above. The helper's own use of combat (a pause with a
fight doesn't end a run) is unchanged.

### 4. Heart rate removed

- Site: the run form's "Avg HR" field, the run-details "Heart rate" tile, `avgHr` on `Run`, its
  validation, and its pass-through in tracked derivation (`buildTrackedRun`, `uploadFromStored`) go.
  An upload or a run that still carries `avgHr` is accepted and the field dropped, so a 0.1.0 helper
  keeps uploading; redrawn and edited runs lose it.
- Helper: no longer collects or uploads heart rate. The treadmill parser still steps over the heart
  rate bytes (the packet layout needs it) but keeps no value.

### 5. In-game miles removed

The "In-game miles" tiles (stats panel and run details), `inGameMi` on `TrackedInfo` and in the stats
summary, `inGameMiles()`, and the README's "story miles vs in-game miles" text (reworded to describe
story miles alone) go. The internal calibration in `lib/miles-ratio.ts` that sizes story miles from
game distance stays: it's how story miles are measured, and nothing of it is shown.

## Rollout

1. Site: lines, fight filter, removals, optional `foes`, the redraw button. Deploy (push to main).
2. Owner signs in and clicks "Redraw tracked runs"; tonight's run gets the new line.
3. Mod 0.2.0 (plugin names + helper foes and no heart rate). Owner closes nothing (the helper exits
   after the game), removes 0.1.0 in Vortex, installs 0.2.0.
4. Next run in the headset: kills show names; Claude reads the logs as before.

## Left to the builder

Exact code structure (a new `lib/road-match.ts` is reasonable), tuning the numbers against the tests,
where the redraw button sits in the owner UI, the plural invariant list, and how the regression
fixture is stored. The approved render's prototype (Python, with its input and a README) is in
`.superpowers/prototypes/route-lines/` (git-ignored) for reference; port its behaviour, not its code.

## Owner actions

- Click "Redraw tracked runs" after the site deploys.
- Reinstall the mod (0.2.0) in Vortex before the next run.
