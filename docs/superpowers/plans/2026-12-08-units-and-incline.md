# km/mi switch and incline line Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a site-wide km/mi switch (default km, fully metric) and the treadmill incline drawn on each tracked run's Height chart.

**Architecture:**
- **Units:** runs stay stored in miles and feet. One pure module, `lib/units.ts`, converts and
  formats for display and form entry. `page.tsx` holds the chosen unit (from `localStorage`) and
  passes it to each sidebar component as a prop.
- **Incline line:** the chart's geometry for the incline (span, stepped path, value at a moment)
  lives in a pure `lib/height-chart.ts`, which `HeightProfile` draws.

**Tech Stack:** Next.js 16 (React, client components), TypeScript, Tailwind, Vitest (node environment; only `lib/**/*.test.ts` and API tests, no component tests).

**Spec:** `docs/superpowers/specs/2026-12-08-units-and-incline-design.md`

## Global Constraints

- **Conversion factors:** 1 mi = 1.609344 km; 1 ft = 0.3048 m.
- **Default unit:** km. Each browser remembers its choice in `localStorage` under the key
  `skyrim-runner.unit`, with values `"km"` or `"mi"`.
- **Storage is unchanged:** runs stay stored in miles (`distanceMi`) and feet. No change to the
  API, the upload format, the helper or stored data.
- **The switch is for everyone:** visible to every visitor, not only the owner.
- **Headset:** the in-game "run saved, 2.54 mi" message is unchanged.
- **Incline line:**
  - blue (`--color-sky-frost: #8fb8de`, a new theme colour), drawn stepped (each 5 s value held
    for its step);
  - its own scale on the right, from 0% to the run's max;
  - shown only when the run's series has an incline above 0.
- **Chart clock:** seconds from belt start, shared by both lines when the incline line shows.
- **No Redraw:** the chart uses `detail.series`, which is already stored.
- **Commits:** local commits only, no `Co-authored-by` or any other attribution trailer, never push.

## Review Focus

1. **A stored unit that isn't `km` or `mi`,** or `localStorage` that throws (private mode,
   blocked storage), falls back to km without an error. Covered by `parseStoredUnit` tests
   (Task 1); the hook wraps storage access in try/catch (Task 2).
2. **Editing a run in km mode without touching its distance** saves the exact miles it had, not a
   rounded round trip (5.2 mi → "8.37" km → 5.2009 mi would be wrong). Test in Task 3.
3. **A run whose incline stayed at 0 all the way** gets no incline line and the chart is drawn as
   before. Test in Task 4.
4. **Height samples that start before belt start, or run past the series' end:** the span covers
   both, so neither line is cut off. Test in Task 4.
5. **Hovering past the series' end** shows the time and height without an incline (no "undefined%"
   or a stale value). Test in Task 4.

---

### Task 1: `lib/units.ts`, conversions and formatting

**Files:**
- Create: `lib/units.ts`
- Test: `lib/units.test.ts`

**Interfaces:**
- Produces (all exported from `lib/units.ts`):
  - `type Unit = "km" | "mi"`
  - `DEFAULT_UNIT: Unit = "km"`, `UNIT_STORAGE_KEY = "skyrim-runner.unit"`, `KM_PER_MI = 1.609344`, `M_PER_FT = 0.3048`
  - `parseStoredUnit(v: string | null): Unit`
  - `distanceIn(mi: number, unit: Unit): number`
  - `toMiles(d: number, unit: Unit): number`
  - `heightIn(ft: number, unit: Unit): number`
  - `formatHeight(ft: number, unit: Unit): string`
  - `formatSpeed(distanceMi: number, durationSec: number, unit: Unit): string`
  - `formatPace(distanceMi: number, durationSec: number, unit: Unit): string`
  - `distanceFieldText(mi: number, unit: Unit): string`
  - `UNIT_TEXT: Record<Unit, { distance: string; runTotal: string; story: string; storyShort: string; perWeek: string; climbed: string; skyrimClimbed: string; formDistance: string }>`

- [ ] **Step 1: Write the failing tests** in `lib/units.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { DEFAULT_UNIT, distanceFieldText, distanceIn, formatHeight, formatPace, formatSpeed, heightIn, parseStoredUnit, toMiles, UNIT_TEXT } from "./units";

describe("parseStoredUnit", () => {
  it("keeps km and mi, and falls back to km for anything else", () => {
    expect(parseStoredUnit("mi")).toBe("mi");
    expect(parseStoredUnit("km")).toBe("km");
    for (const v of [null, "", "miles", "KM", " km"]) expect(parseStoredUnit(v)).toBe("km");
    expect(DEFAULT_UNIT).toBe("km");
  });
});

describe("conversions", () => {
  it("converts miles and feet", () => {
    expect(distanceIn(5.2, "mi")).toBe(5.2);
    expect(distanceIn(5.2, "km")).toBeCloseTo(8.3685888, 6);
    expect(toMiles(8.3685888, "km")).toBeCloseTo(5.2, 6);
    expect(toMiles(5.2, "mi")).toBe(5.2);
    expect(heightIn(1000, "km")).toBeCloseTo(304.8, 6);
    expect(heightIn(1000, "mi")).toBe(1000);
  });
});

describe("formatting", () => {
  it("formats heights", () => {
    expect(formatHeight(884, "mi")).toBe("884 ft");
    expect(formatHeight(884, "km")).toBe("269 m");
    expect(formatHeight(3281, "km")).toBe("1,000 m");
  });
  it("formats speed", () => {
    expect(formatSpeed(5, 3600, "mi")).toBe("5.0 mph");
    expect(formatSpeed(5, 3600, "km")).toBe("8.0 km/h");
  });
  it("formats pace per unit", () => {
    expect(formatPace(1, 480, "mi")).toBe("8:00 /mi");
    expect(formatPace(1, 480, "km")).toBe("4:58 /km");
  });
  it("writes a distance for the form field", () => {
    expect(distanceFieldText(5.2, "mi")).toBe("5.2");
    expect(distanceFieldText(5.2, "km")).toBe("8.37");
    expect(distanceFieldText(3.10686, "km")).toBe("5");
  });
  it("names things in the unit", () => {
    expect(UNIT_TEXT.km).toEqual({
      distance: "km", runTotal: "Km run", story: "Story km", storyShort: "story km", perWeek: "Km per week",
      climbed: "Meters climbed", skyrimClimbed: "Skyrim meters climbed", formDistance: "Distance (km)",
    });
    expect(UNIT_TEXT.mi).toEqual({
      distance: "mi", runTotal: "Miles run", story: "Story miles", storyShort: "story mi", perWeek: "Miles per week",
      climbed: "Feet climbed", skyrimClimbed: "Skyrim feet climbed", formDistance: "Distance (mi)",
    });
  });
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run lib/units.test.ts`
Expected: FAIL, cannot resolve `./units`.

- [ ] **Step 3: Implement `lib/units.ts`** with the interfaces above. Notes:
  - `formatPace` is seconds per unit of distance, rounded to whole seconds, as `m:ss /km` or `m:ss /mi` (same shape as the old `run-metrics` `formatPace`).
  - `formatSpeed` uses one decimal and `km/h` or `mph`.
  - `formatHeight` rounds, uses `toLocaleString("en-US")`, and appends ` m` or ` ft`.
  - `distanceFieldText`: `"mi"` gives `String(mi)` (as the form does today); `"km"` gives `String(Number((mi * KM_PER_MI).toFixed(2)))`.

- [ ] **Step 4: Run them and see them pass**

Run: `npx vitest run lib/units.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/units.ts lib/units.test.ts
git commit -m "Units module: km and mi (km by default), metres and feet, speed, pace and form text in either unit, and the labels each unit uses"
```

---

### Task 2: The switch, and every display in the chosen unit

**Files:**
- Create: `hooks/useUnit.ts`, `components/sidebar/UnitSwitch.tsx`
- Modify:
  - `app/page.tsx`
  - `components/sidebar/StatsPanel.tsx`
  - `components/sidebar/WeeklyChart.tsx`
  - `components/sidebar/RunList.tsx`
  - `components/sidebar/RunDetails.tsx`
  - `components/sidebar/HeightProfile.tsx` (unit only; the incline comes in Task 4)
  - `README.md`

**Interfaces:**
- Consumes: everything in Task 1.
- Produces:
  - `useUnit(): [Unit, (u: Unit) => void]`, which starts at `DEFAULT_UNIT`. After mount it reads
    `localStorage[UNIT_STORAGE_KEY]` through `parseStoredUnit`. The setter writes it. Every
    storage access is in try/catch, and a failure keeps the in-memory unit.
  - `UnitSwitch({ unit, onChange }: { unit: Unit; onChange: (u: Unit) => void })`: two buttons,
    "km" and "mi", with `aria-pressed`, styled like the form's "Auto" colour chip (Cinzel 10px
    uppercase, gold border when pressed).
  - These components gain a `unit: Unit` prop: `StatsPanel`, `WeeklyChart`, `RunList`,
    `RunDetails` and `HeightProfile`.

- [ ] **Step 1: Write `useUnit` and `UnitSwitch`.** In `page.tsx`, call `useUnit()` and render
  `<div className="flex justify-end px-4 pt-3"><UnitSwitch …/></div>` as the first thing in the
  sidebar's non-form branch (above "+ Log Run"). The switch is not shown while the form is open,
  so the unit can't change under typed text.
- [ ] **Step 2: Pass `unit` down and switch every display.**
  - `StatsPanel`: the `runTotal` label with `distanceIn(...).toFixed(1)`, and the `story` label
    with `distanceIn(summary.skyrimMi, unit).toFixed(1)`.
  - `WeeklyChart`: the `perWeek` title, with `this week` and the column readouts as
    `${Number(distanceIn(n, unit).toFixed(1))} ${unit}`. Column heights stay proportional to
    miles, so the shape is unchanged.
  - `RunList` row: `${Number(distanceIn(mi, unit).toFixed(2))} ${unit}` and `formatSpeed`.
  - `RunDetails` tiles:
    - Distance: `toFixed(2)` plus the unit;
    - Pace: `formatPace`;
    - Avg speed: `formatSpeed`;
    - the `climbed` and `skyrimClimbed` labels, with `int(heightIn(ft, unit))`;
    - the `story` label with `distanceIn(t.storyMi, unit).toFixed(1)`.
  - `HeightProfile`: `formatHeight(ft, unit)` replaces its `feet()` in the labels, the readout and
    the aria-label.
- [ ] **Step 3: README.** In the first section, add one sentence after the "story miles"
  sentence: "A km | mi switch at the top of the sidebar picks the units (km by default); each
  browser remembers its choice. Runs are stored in miles either way."
- [ ] **Step 4: Verify**

Run: `npm test; npm run lint; npm run build`
Expected: all tests pass, lint clean, build succeeds.

Then run `npm run dev` and load `http://localhost:3000`. Check:
- the switch shows "km" pressed;
- the tiles read "Km run" and "Story km";
- clicking "mi" switches every number on the page, and a reload keeps "mi";
- the console shows no hydration warning.

- [ ] **Step 5: Commit**

```bash
git add hooks/useUnit.ts components/sidebar/UnitSwitch.tsx app/page.tsx components/sidebar/StatsPanel.tsx components/sidebar/WeeklyChart.tsx components/sidebar/RunList.tsx components/sidebar/RunDetails.tsx components/sidebar/HeightProfile.tsx README.md
git commit -m "A km | mi switch at the top of the sidebar, km by default and remembered per browser: totals, the weekly chart, the run list, a run's tiles and its Height chart show km, km/h, pace per km, story km and metres, or miles and feet"
```

---

### Task 3: The run form in the chosen unit

**Files:**
- Modify: `lib/run-form.ts`, `components/forms/RunForm.tsx`, `app/page.tsx` (pass `unit` to `RunForm`)
- Test: `lib/run-form.test.ts`

**Interfaces:**
- Consumes: Task 1's `Unit`, `distanceFieldText`, `toMiles`, `formatSpeed`, `formatPace`, `distanceIn`, `UNIT_TEXT`.
- Produces: changed signatures:
  - `fieldsFromRun(run: Run | undefined, today: Date, unit: Unit): RunFormFields`
  - `formToInput(f: RunFormFields, stops: string[], unit: Unit, initial?: Run): Validation`
  - `RunForm` gains the prop `unit: Unit`.

- [ ] **Step 1: Update the existing tests and write the new ones.** In `lib/run-form.test.ts`,
  existing calls pass `"mi"` as the unit (their expectations stay). Add:

```ts
describe("the form in km", () => {
  const run: Run = { id: "a", date: "2026-11-30", stops, durationSec: 2890, distanceMi: 5.2, color: "#1f4e9c", createdAt: "2026-11-30T12:00:00.000Z" };

  it("shows a run's distance in km", () => {
    expect(fieldsFromRun(run, new Date(2026, 11, 5), "km").distance).toBe("8.37");
  });

  it("saves typed km as miles", () => {
    const v = formToInput({ ...blank, distance: "10" }, stops, "km");
    expect(v.ok && v.value.distanceMi).toBeCloseTo(6.2137119, 6);
  });

  it("keeps a run's exact miles when its distance wasn't changed", () => {
    const f = fieldsFromRun(run, new Date(2026, 11, 5), "km");
    const v = formToInput(f, stops, "km", run);
    expect(v.ok && v.value.distanceMi).toBe(5.2);
  });

  it("names the limit in km", () => {
    const v = formToInput({ ...blank, distance: "200" }, stops, "km");
    expect(!v.ok && v.errors.distanceMi).toBe("Enter a distance between 0 and 160.9 km");
  });
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run lib/run-form.test.ts`
Expected: the new tests FAIL (the km field shows "5.2", and the error says miles).

- [ ] **Step 3: Implement.**
  - `fieldsFromRun` fills `distance` with `distanceFieldText(run.distanceMi, unit)`.
  - `formToInput` converts the typed distance with `toMiles(…, unit)`. When
    `initial && f.distance.trim() === distanceFieldText(initial.distanceMi, unit)`, it uses
    `initial.distanceMi` instead.
  - In km mode it replaces a `distanceMi` error with
    `` `Enter a distance between 0 and ${(100 * KM_PER_MI).toFixed(1)} km` ``.
  - In `RunForm`:
    - the distance label is `UNIT_TEXT[unit].formDistance`, and the placeholder is `"8.4"` in km
      and `"5.2"` in mi;
    - the readouts use `formatSpeed` and `formatPace` on the distance converted with `toMiles`;
    - the story readout is labelled `UNIT_TEXT[unit].storyShort`, with
      `distanceIn(skyrimMiles(...), unit).toFixed(1)`;
    - `formToInput` is called with `(fields, stops, unit, initial)`.
  - `page.tsx` passes `unit` to `RunForm`.

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx vitest run lib/run-form.test.ts`
Expected: PASS.

- [ ] **Step 5: Remove the old miles-only helpers.** Delete `speedMph`, `paceSecPerMi` and `formatPace` from `lib/run-metrics.ts` and their tests from `lib/run-metrics.test.ts`, once `grep -rn "speedMph(\|paceSecPerMi\|formatPace" app components hooks lib --include=*.ts --include=*.tsx` shows only `lib/units.ts` (`speedMph` as a data field name in the series is not this function).

Run: `npm test; npm run lint; npm run build`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add lib/run-form.ts lib/run-form.test.ts components/forms/RunForm.tsx app/page.tsx lib/run-metrics.ts lib/run-metrics.test.ts
git commit -m "The run form in km: distance typed and shown in km (stored in miles), speed, pace and story distance in km, the limit named in km, and an unchanged distance keeps its exact miles"
```

---

### Task 4: The incline line on the Height chart

**Files:**
- Create: `lib/height-chart.ts`
- Test: `lib/height-chart.test.ts`
- Modify: `components/sidebar/HeightProfile.tsx`, `components/sidebar/RunDetails.tsx`, `app/globals.css`

**Interfaces:**
- Consumes: Task 1's `formatHeight`; `TrackedDetail["series"]` from `lib/tracked-types.ts`.
- Produces (from `lib/height-chart.ts`):
  - `type InclineSeries = { stepSec: number; inclinePct: number[] }`
  - `inclineMax(series: InclineSeries | undefined): number | null`: the highest incline, or null
    when there's no series or nothing above 0 (then no line).
  - `chartSpan(points: { tSec: number }[], series: InclineSeries | null): { t0: number; t1: number }`:
    - with a series: `t0 = min(0, first point)` and `t1 = max(last point, inclinePct.length × stepSec)`;
    - with `null`: the first and last point (as today).
  - `inclineAt(series: InclineSeries, tSec: number): number | null`: the value of the step
    holding `tSec`, or null when `tSec < 0` or `tSec ≥ length × stepSec`.
  - `inclineStepPath(series: InclineSeries, x: (t: number) => number, y: (pct: number) => number): string`
- `HeightProfile` props become `{ points; series?: InclineSeries; unit: Unit }`.

- [ ] **Step 1: Write the failing tests** in `lib/height-chart.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { chartSpan, inclineAt, inclineMax, inclineStepPath } from "./height-chart";

const s = { stepSec: 5, inclinePct: [0, 2, 2, 7.5] };

describe("inclineMax", () => {
  it("is the highest value, or null when there's nothing to draw", () => {
    expect(inclineMax(s)).toBe(7.5);
    expect(inclineMax({ stepSec: 5, inclinePct: [0, 0, 0] })).toBeNull();
    expect(inclineMax({ stepSec: 5, inclinePct: [] })).toBeNull();
    expect(inclineMax(undefined)).toBeNull();
  });
});

describe("chartSpan", () => {
  it("runs from belt start to the later end when the incline is drawn", () => {
    expect(chartSpan([{ tSec: 3 }, { tSec: 12 }], s)).toEqual({ t0: 0, t1: 20 });
    expect(chartSpan([{ tSec: -2 }, { tSec: 31 }], s)).toEqual({ t0: -2, t1: 31 });
  });
  it("is the height's own span without an incline", () => {
    expect(chartSpan([{ tSec: 3 }, { tSec: 12 }], null)).toEqual({ t0: 3, t1: 12 });
  });
});

describe("inclineAt", () => {
  it("holds each value for its step and is null outside the series", () => {
    expect(inclineAt(s, 0)).toBe(0);
    expect(inclineAt(s, 5)).toBe(2);
    expect(inclineAt(s, 19.9)).toBe(7.5);
    expect(inclineAt(s, 20)).toBeNull();
    expect(inclineAt(s, -1)).toBeNull();
  });
});

describe("inclineStepPath", () => {
  it("draws steps, merging equal neighbours, to the series' end", () => {
    expect(inclineStepPath(s, (t) => t, (p) => p)).toBe("M0.0 0.0 H5.0 V2.0 H15.0 V7.5 H20.0");
  });
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run lib/height-chart.test.ts`
Expected: FAIL, cannot resolve `./height-chart`.

- [ ] **Step 3: Implement `lib/height-chart.ts`** with the interfaces above. Path numbers use
  `toFixed(1)`, and segments are joined by single spaces. The path starts with
  `M x(0) y(first)`. Each change of value gives `H x(k·step) V y(value)`. It ends with
  `H x(length·step)`.

- [ ] **Step 4: Run them and see them pass**

Run: `npx vitest run lib/height-chart.test.ts`
Expected: PASS.

- [ ] **Step 5: Draw it.**
  - **Theme colour:** add `--color-sky-frost: #8fb8de;` to `app/globals.css` next to the other
    `--color-sky-*`.
  - **Data:** `RunDetails` passes `series={detail.series}` and `unit`.
  - **`HeightProfile`, when `inclineMax(series)` isn't null:**
    - span from `chartSpan(points, series)`;
    - `PAD.r` of 30, so the right-hand labels fit;
    - incline y from 0 at the bottom to max at the top of the plot;
    - the stepped path in `var(--color-sky-frost)` at strokeWidth 1.5, with no fill, drawn
      after the gold area and line;
    - right-aligned labels `${max}%` at the top and `0%` at the bottom, in the frost colour;
    - a key in the header row: a gold "— height" and a frost "— incline" in 9px Cinzel;
    - the hover readout appends ` · ${Number(pct.toFixed(1))}%` when
      `inclineAt(series, hp.tSec)` isn't null;
    - the aria-label adds ", incline 0 to {max}%".
  - **Without an incline:** exactly today's chart (apart from Task 2's unit).
- [ ] **Step 6: Verify**

Run: `npm test; npm run lint; npm run build`
Expected: all pass.

With `npm run dev` and a tracked run in local data, select a run that has incline: the blue
stepped line shows with its right scale, and hovering shows `time · height · incline`. If there's
no tracked run locally, PUT `fixtures/tracked-run.sample.json` (README, "Tracked runs") to make
one.

- [ ] **Step 7: Commit**

```bash
git add lib/height-chart.ts lib/height-chart.test.ts components/sidebar/HeightProfile.tsx components/sidebar/RunDetails.tsx app/globals.css
git commit -m "The Height chart shows the treadmill's incline: a frost-blue stepped line on its own 0 to max % scale, on the same clock from belt start, with the incline in the hover readout; runs that stayed at 0% are drawn as before"
```
