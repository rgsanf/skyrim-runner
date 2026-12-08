/** One on-map sample: [tSec from startedAt, x, y, z], all integers, game units. */
export type TrackPoint = [number, number, number, number];

export interface UploadFight {
  startSec: number;
  endSec: number;
  x: number;
  y: number;
  z: number;
  onMap: boolean;
  kills: number;
  hits: number;
}

/** What the PC helper uploads when a run ends (formats section 4, v1). */
export interface TrackedRunUpload {
  v: 1;
  date: string; // YYYY-MM-DD, local date at belt start
  startedAt: string; // UTC, whole seconds
  endedAt: string;
  durationSec: number;
  distanceMi: number;
  inclinePct: number;
  climbFt: number;
  calories?: number;
  avgHr?: number;
  series: { stepSec: number; speedMph: number[]; inclinePct: number[] };
  track: TrackPoint[][];
  fights: UploadFight[];
}

/** Heavy per-run data, stored apart from the light Run and loaded for one selected run. */
export interface TrackedDetail {
  track: TrackPoint[][];
  series: TrackedRunUpload["series"];
  fights: UploadFight[];
  heightProfile: { tSec: number; ft: number }[];
}

/** Derived from an upload for display; stored on a tracked Run. */
export interface TrackedInfo {
  startedAt: string;
  endedAt: string;
  climbFt: number;
  skyrimClimbFt: number;
  inGameMi: number;
  storyMi: number;
  pathPx: [number, number][][];
  fights: { startSec: number; endSec: number; px: [number, number] | null; kills: number; hits: number }[];
  fightSec: number;
  kills: number;
  hits: number;
}

export const UPLOAD_LIMITS = { trackPoints: 30000, seriesLength: 30000, fights: 500, bodyBytes: 2_000_000 };
