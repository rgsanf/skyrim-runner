// The Height chart's treadmill incline line: one value per step from belt start, each held for
// its step. Times are seconds from belt start, like the height points.

export type InclineSeries = { stepSec: number; inclinePct: number[] };

/** The highest incline, or null when there's no series or it never rose above 0 (no line then). */
export function inclineMax(series: InclineSeries | undefined): number | null {
  if (!series || series.inclinePct.length === 0) return null;
  const max = Math.max(...series.inclinePct);
  return max > 0 ? max : null;
}

const seriesEnd = (s: InclineSeries) => s.inclinePct.length * s.stepSec;

/**
 * The chart's time span. With an incline line it runs from belt start (or an earlier height
 * point) to the later of the last height point and the series' end; without one it is the
 * height's own span.
 */
export function chartSpan(points: { tSec: number }[], series: InclineSeries | null): { t0: number; t1: number } {
  const first = points[0].tSec;
  const last = points[points.length - 1].tSec;
  if (!series) return { t0: first, t1: last };
  return { t0: Math.min(0, first), t1: Math.max(last, seriesEnd(series)) };
}

/** The incline at `tSec`, or null outside the series. */
export function inclineAt(series: InclineSeries, tSec: number): number | null {
  if (tSec < 0 || tSec >= seriesEnd(series)) return null;
  return series.inclinePct[Math.floor(tSec / series.stepSec)] ?? null;
}

/** An SVG path of the incline as steps, to the series' end; equal neighbours make one step. */
export function inclineStepPath(series: InclineSeries, x: (t: number) => number, y: (pct: number) => number): string {
  const v = series.inclinePct;
  if (v.length === 0) return "";
  const f = (n: number) => n.toFixed(1);
  const parts = [`M${f(x(0))} ${f(y(v[0]))}`];
  for (let k = 1; k < v.length; k++) {
    if (v[k] !== v[k - 1]) parts.push(`H${f(x(k * series.stepSec))}`, `V${f(y(v[k]))}`);
  }
  parts.push(`H${f(x(seriesEnd(series)))}`);
  return parts.join(" ");
}
