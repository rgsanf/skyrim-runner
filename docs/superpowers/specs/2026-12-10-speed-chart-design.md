# Speed & incline chart in place of the Height chart

**Why:** the owner wants to see how a run's speed changed over the run. Average speed was
already shown in two places, the run list row and the "Avg speed" tile, but both are one
number for the whole run. The 5 s speed series is stored with every tracked run and already
sent to the browser (`TrackedDetail.series.speedMph`), but nothing drew it. Seeing mockups,
the owner also decided the Skyrim height chart isn't needed.

**Decided with the owner (from mockups of the 2026-12-09 run):**
- The Height chart (Skyrim height above sea level) is removed.
- In its place, under a tracked run's details, one chart shows the treadmill's speed and
  incline together, on the same clock.
- Speed is the real readings smoothed over 35 seconds (each 5 s reading averaged with the 3 on
  either side), not flat steps. Where the belt held a speed, the line stays flat.
- Speed and incline must be easy to tell apart: green against the incline blue was rejected.

**Approaches:**
- Speed as a third line on the Height chart. Rejected: three scales on one small chart, and
  the speed and incline steps cross all the way along.
- Speed on its own chart under Height, drawn as steps. Rejected by the owner: no flat steps.
- Speed as a smooth curve through one point per speed setting. Rejected: a held speed draws as
  a long slope, far from the real reading.
- Incline on both charts. Rejected: drawn twice. Then the owner dropped the Height chart.
- Chosen: one Speed & incline chart, speed smoothed over 35 s, incline as steps.

**Design:**
- Speed is a gold line with a light gold fill, on a scale from 0 to the run's highest real
  reading (labelled on the left). The incline is the existing blue steps on its own scale on
  the right, drawn only when it ever rose above 0. The title is "Speed & incline" with a
  legend, or just "Speed" with the unit when there's no incline line.
- Colours (my call, as the owner was away): gold `--color-sky-gold` for speed and frost
  `--color-sky-frost` for incline, the pair the old Height chart used. The dataviz palette
  validator gives it ΔE 18.5 for normal and colour-blind vision, against 10–13 for any
  green tried. The leaf green `#7cc47a` from the last mockup was the runner-up.
- Hovering or touching shows a line, a dot and a readout of the **real** reading at that
  moment ("26:37 · 3.4 km/h · 14.5%"), not the smoothed value, so the dot can sit off the line.
- Speeds follow the km/mi switch (km/h or mph).
- The chart is shown for a tracked run with at least 2 readings.

**Builder's calls:**
- `lib/height-chart.ts` became `lib/speed-chart.ts`: the incline helpers stay, with
  `smoothSpeed`, `speedLinePath` and `readingAt` added, all tested.
- `lib/units.ts` gained `speedIn` and `SPEED_UNIT`; `formatSpeed` uses `SPEED_UNIT`.
- `components/sidebar/HeightProfile.tsx` is replaced by `SpeedChart.tsx`.
- The server still derives, stores and sends `heightProfile` (and `skyrimClimbFt`); nothing
  draws them now. Removing them touches the store, the API and stored rows, so it is left for
  later.
- No change to the helper, the plugin or the upload format.
