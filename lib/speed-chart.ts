// The Speed & incline chart of a tracked run, drawn from the treadmill's series: one reading per
// step from belt start, each held for its step. Times are seconds from belt start.

import type { TrackedRunUpload } from "./tracked-types";

export type TreadmillSeries = TrackedRunUpload["series"];

/** The end of the last step. */
export const seriesEnd = (s: TreadmillSeries) => s.speedMph.length * s.stepSec;

/** The highest incline, or null when it never rose above 0 (no incline line then). */
export function inclineMax(s: TreadmillSeries): number | null {
  if (s.inclinePct.length === 0) return null;
  const max = Math.max(...s.inclinePct);
  return max > 0 ? max : null;
}

/** The real reading at `tSec`, or null outside the series. */
export function readingAt(s: TreadmillSeries, tSec: number): { mph: number; inclinePct: number } | null {
  if (tSec < 0 || tSec >= seriesEnd(s)) return null;
  const k = Math.floor(tSec / s.stepSec);
  return { mph: s.speedMph[k], inclinePct: s.inclinePct[k] };
}

const f = (n: number) => n.toFixed(1);

/** An SVG path of the incline as steps, to the series' end; equal neighbours make one step. */
export function inclineStepPath(s: TreadmillSeries, x: (t: number) => number, y: (pct: number) => number): string {
  const v = s.inclinePct;
  if (v.length === 0) return "";
  const parts = [`M${f(x(0))} ${f(y(v[0]))}`];
  for (let k = 1; k < v.length; k++) {
    if (v[k] !== v[k - 1]) parts.push(`H${f(x(k * s.stepSec))}`, `V${f(y(v[k]))}`);
  }
  parts.push(`H${f(x(seriesEnd(s)))}`);
  return parts.join(" ");
}

/**
 * Each reading averaged with the readings around it (`window` in all, centred; fewer at the
 * ends). 7 readings is 35 s at the 5 s step: jumps become slopes, a held speed stays flat.
 */
export function smoothSpeed(mph: number[], window = 7): number[] {
  const half = Math.floor(window / 2);
  return mph.map((_, k) => {
    const from = Math.max(0, k - half);
    const to = Math.min(mph.length - 1, k + half);
    let sum = 0;
    for (let j = from; j <= to; j++) sum += mph[j];
    return sum / (to - from + 1);
  });
}

/** An SVG path through the smoothed speed, a point in the middle of each step; "" under 2 readings. */
export function speedLinePath(s: TreadmillSeries, x: (t: number) => number, y: (mph: number) => number): string {
  if (s.speedMph.length < 2) return "";
  return smoothSpeed(s.speedMph)
    .map((mph, k) => `${k ? "L" : "M"}${f(x((k + 0.5) * s.stepSec))} ${f(y(mph))}`)
    .join(" ");
}
