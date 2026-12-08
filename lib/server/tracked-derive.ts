import { deriveTrackedInfo, heightProfile, townsPassed } from "@/lib/track";
import type { TrackedDetail, TrackedRunUpload } from "@/lib/tracked-types";
import type { Run } from "@/lib/types";

/** What the owner can change on a tracked run, kept when it is rebuilt. */
export type KeptFields = Pick<Run, "id" | "color" | "createdAt" | "notes">;

const round1 = (v: number) => Math.round(v * 10) / 10;

/** The one derivation shared by upload and rederive: summary Run plus heavy detail. */
export function buildTrackedRun(u: TrackedRunUpload, kept: KeptFields): { run: Run; detail: TrackedDetail } {
  const info = deriveTrackedInfo(u);
  const run: Run = {
    id: kept.id,
    kind: "tracked",
    date: u.date,
    stops: townsPassed(info.pathPx),
    durationSec: u.durationSec,
    distanceMi: u.distanceMi,
    inclinePct: round1(u.inclinePct),
    ...(u.calories !== undefined && { calories: u.calories }),
    ...(u.avgHr !== undefined && { avgHr: u.avgHr }),
    ...(kept.notes !== undefined && { notes: kept.notes }),
    color: kept.color,
    createdAt: kept.createdAt,
    tracked: info,
  };
  const detail: TrackedDetail = {
    track: u.track,
    series: u.series,
    fights: u.fights,
    heightProfile: heightProfile(u.track),
  };
  return { run, detail };
}

/** Rebuilds the upload from a stored tracked run and its detail. */
export function uploadFromStored(run: Run & { tracked: NonNullable<Run["tracked"]> }, d: TrackedDetail): TrackedRunUpload {
  return {
    v: 1,
    date: run.date,
    startedAt: run.tracked.startedAt,
    endedAt: run.tracked.endedAt,
    durationSec: run.durationSec,
    distanceMi: run.distanceMi,
    inclinePct: run.inclinePct ?? 0,
    climbFt: run.tracked.climbFt,
    ...(run.calories !== undefined && { calories: run.calories }),
    ...(run.avgHr !== undefined && { avgHr: run.avgHr }),
    series: d.series,
    track: d.track,
    fights: d.fights,
  };
}
