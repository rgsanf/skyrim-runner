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
  /**
   * The path as recorded, in game units (x, y): no road matching, drawn through fights, a piece
   * that picks up where the last stopped joined to it. Absent on runs stored before, until redrawn.
   */
  pathGame?: [number, number][][];
  /**
   * The stretches of pathGame walked while the belt stood still (in fights, mostly), drawn in a
   * darker shade of the run's color. Absent on runs stored before, until redrawn.
   */
  pathStopped?: [number, number][][];
  /**
   * Fights: the belt stopped for combat with a kill (lib/track.ts fightsByStop). startSec and
   * endSec: the belt stopping and starting again, seconds from the start. game: its marker, in
   * game units, on its stretch of path in the middle of the ground it covered (lib/track.ts
   * fightMarker); null when the game's last fight in it began off the map. stopSec:
   * the seconds the belt stood still in it, its fight time. game and stopSec are absent on runs
   * stored before, until redrawn (and their times are the game's combat).
   */
  fights: {
    startSec: number;
    endSec: number;
    game?: [number, number] | null;
    stopSec?: number;
    kills: number;
    hits: number;
    foes?: Foe[];
  }[];
  /**
   * Fight Time: the seconds the belt stood still in fights (overlapping fights once); a run's
   * Total Time adds them to its belt time. Absent on runs stored before, until redrawn.
   */
  fightStopSec?: number;
  /**
   * The belt's stops with no fight in them, [from, to] seconds from the start, which the run clock
   * skips (lib/run-clock.ts). Absent on runs stored before, until redrawn.
   */
  pauses?: [number, number][];
  /** The fastest treadmill reading. Absent on runs stored before, until redrawn. */
  topSpeedMph?: number;
  kills: number;
  hits: number;
}

/**
 * Game units a simplified game path may stray from the recorded one: two pixels of the map at
 * full resolution (lib/satellite-view.json), inside the drawn line's half-width, while
 * keeping the run list (which carries every run's path) small.
 */
export const GAME_PATH_TOL = 16;

export const UPLOAD_LIMITS = { trackPoints: 30000, seriesLength: 30000, fights: 500, bodyBytes: 2_000_000, foesPerFight: 50, foeName: 64 };
