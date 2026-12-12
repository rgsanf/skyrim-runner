// The run clock: seconds from a tracked run's start with its pauses (the belt's stops with no
// fight in them) left out, so it counts what the run's Total time counts, running and fights.

import type { TrackedRunUpload } from "./tracked-types";

type Span = [number, number];

/** `t` seconds from the start on the run clock: less the pauses before it (it holds still through one). */
export function runClock(t: number, pauses: readonly Span[]): number {
  let skipped = 0;
  for (const [from, to] of pauses) skipped += Math.max(0, Math.min(to, t) - from);
  return t - skipped;
}

/** The treadmill's readings with those in pauses left out, so their steps run on the run clock. */
export function runSeries(s: TrackedRunUpload["series"], pauses: readonly Span[]): TrackedRunUpload["series"] {
  if (pauses.length === 0) return s;
  const kept = (k: number) => !pauses.some(([from, to]) => k * s.stepSec >= from && (k + 1) * s.stepSec <= to);
  return { stepSec: s.stepSec, speedMph: s.speedMph.filter((_, k) => kept(k)), inclinePct: s.inclinePct.filter((_, k) => kept(k)) };
}
