/** One on-map sample: [tSec from startedAt, x, y, z], all integers, game units. */
export type TrackPoint = [number, number, number, number];

/** Kills of one name in a fight, as the game names the victim ("Wolf", "Frost Troll"). */
export interface Foe {
  name: string;
  n: number;
}

export interface UploadFight {
  startSec: number;
  endSec: number;
  x: number;
  y: number;
  z: number;
  onMap: boolean;
  kills: number;
  hits: number;
  /** Named kills, most first then by name; absent when none is named (older helpers name none). */
  foes?: Foe[];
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
  storyMi: number;
  /** The path in map units, kept to the paper map's roads where it followed them (lib/road-match.ts). */
  pathPx: [number, number][][];
  /**
   * The path as recorded, in game units (x, y), for the realistic map: no road matching, only
   * joined as pathPx is, and drawn through fights (pathPx holds still while one lasts). Absent on
   * runs stored before, until redrawn.
   */
  pathGame?: [number, number][][];
  /**
   * Fights with at least one kill. px: on the drawn paper path; game: where the fight was, in game
   * units (absent on runs stored before, until redrawn).
   */
  fights: {
    startSec: number;
    endSec: number;
    px: [number, number] | null;
    game?: [number, number] | null;
    kills: number;
    hits: number;
    foes?: Foe[];
  }[];
  fightSec: number;
  /** Seconds the belt stood still during fights with a kill; a run's Time adds them. Absent on runs stored before, until redrawn. */
  fightStopSec?: number;
  kills: number;
  hits: number;
}

export const UPLOAD_LIMITS = { trackPoints: 30000, seriesLength: 30000, fights: 500, bodyBytes: 2_000_000, foesPerFight: 50, foeName: 64 };
