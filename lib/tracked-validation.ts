import { validDate } from "./run-validation";
import { sortFoes } from "./foes";
import type { Foe, TrackedRunUpload, TrackPoint, UploadFight } from "./tracked-types";
import { UPLOAD_LIMITS } from "./tracked-types";

/** `tooLarge` marks a count limit (points, series, fights) being exceeded; the route answers 413. */
export type TrackedValidation =
  | { ok: true; value: TrackedRunUpload }
  | { ok: false; errors: Record<string, string>; tooLarge?: boolean };

/** Game-unit bounds; Tamriel spans roughly +-250,000 in x and y. */
const XY_MAX = 400_000;
const Z_MAX = 100_000;
const MAX_SPAN_SEC = 172_800; // 2 days
const SPAN_SLACK_SEC = 60;
const COUNT_MAX = 10_000;

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isInt = (v: unknown): v is number => isNum(v) && Number.isInteger(v);

/** UTC timestamp in whole seconds, e.g. 2026-12-07T18:02:11Z; returns epoch ms or null. */
function parseUtc(s: unknown): number | null {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(s)) return null;
  const ms = Date.parse(s);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 19) + "Z" !== s) return null;
  return ms;
}

/** Checks an upload from the helper; unknown fields are dropped. */
export function validateTrackedUpload(input: unknown): TrackedValidation {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, errors: { form: "Expected a run" } };
  }
  const i = input as Record<string, unknown>;
  const errors: Record<string, string> = {};
  let tooLarge = false;

  if (i.v !== 1) errors.v = "Unsupported upload version";
  if (!validDate(i.date)) errors.date = "Pick a valid date";

  const start = parseUtc(i.startedAt);
  const end = parseUtc(i.endedAt);
  if (start === null) errors.startedAt = "Enter a UTC time like 2026-12-07T18:02:11Z";
  if (end === null) errors.endedAt = "Enter a UTC time like 2026-12-07T18:02:11Z";
  else if (start !== null && end < start) errors.endedAt = "Ended before it started";
  else if (start !== null && (end - start > MAX_SPAN_SEC * 1000 || end === start)) {
    errors.endedAt = "A run must last more than 0 seconds and at most 2 days";
  }
  // Latest second a sample or fight may carry; unbounded only when the times already failed.
  const maxT = start !== null && end !== null && !errors.endedAt ? (end - start) / 1000 + SPAN_SLACK_SEC : Infinity;

  if (!isInt(i.durationSec) || i.durationSec < 1 || i.durationSec > 86400) {
    errors.durationSec = "Enter a time";
  }
  if (!isNum(i.distanceMi) || i.distanceMi <= 0 || i.distanceMi > 100) {
    errors.distanceMi = "Enter a distance between 0 and 100 miles";
  }
  if (!isNum(i.inclinePct) || i.inclinePct < 0 || i.inclinePct > 15) {
    errors.inclinePct = "Incline must be between 0 and 15%";
  }
  if (!isNum(i.climbFt) || i.climbFt < 0) errors.climbFt = "Climb must be zero or more feet";

  const optional: [keyof TrackedRunUpload, number, number, string][] = [
    ["calories", 0, 10000, "Calories must be a whole number up to 10,000"],
  ];
  for (const [key, min, max, msg] of optional) {
    const v = i[key];
    if (v === undefined || v === null) continue;
    if (!isInt(v) || v < min || v > max) errors[key] = msg;
  }

  // series: one value per stepSec, equal lengths
  const s = i.series as Record<string, unknown> | null | undefined;
  if (typeof s !== "object" || s === null || Array.isArray(s)) {
    errors.series = "Expected a series";
  } else if (s.stepSec !== 5) {
    errors.series = "Series step must be 5 seconds";
  } else if (!Array.isArray(s.speedMph) || !Array.isArray(s.inclinePct) || s.speedMph.length !== s.inclinePct.length) {
    errors.series = "Series must have equal lengths";
  } else if (s.speedMph.length > UPLOAD_LIMITS.seriesLength) {
    errors.series = "Series too long";
    tooLarge = true;
  } else if (!s.speedMph.every((v) => isNum(v) && v >= 0 && v <= 30) || !s.inclinePct.every((v) => isNum(v) && v >= 0 && v <= 15)) {
    errors.series = "Series values out of range";
  }

  // track: pieces of [tSec, x, y, z] integer points, tSec non-decreasing within a piece
  if (!Array.isArray(i.track) || !i.track.every((p) => Array.isArray(p))) {
    errors.track = "Expected track pieces";
  } else {
    const pieces = i.track as unknown[][];
    const total = pieces.reduce((n, p) => n + p.length, 0);
    if (total > UPLOAD_LIMITS.trackPoints) {
      errors.track = "Too many points";
      tooLarge = true;
    } else {
      const bad = pieces.some((piece) =>
        piece.some((pt, k) => {
          if (!Array.isArray(pt) || pt.length !== 4 || !pt.every(isInt) || pt[0] < 0 || pt[0] > maxT) return true;
          if (!inWorld(pt[1], pt[2], pt[3])) return true;
          const prev = piece[k - 1] as number[] | undefined;
          return prev !== undefined && pt[0] < prev[0];
        }),
      );
      if (bad) errors.track = "Track points must be [seconds, x, y, z] whole numbers inside the run and the world, with time not going backwards";
    }
  }

  if (!Array.isArray(i.fights)) errors.fights = "Expected fights";
  else if (i.fights.length > UPLOAD_LIMITS.fights) {
    errors.fights = "Too many fights";
    tooLarge = true;
  } else if (!i.fights.every((f) => validFight(f, maxT))) errors.fights = "Fights need whole-number times, position, kills and hits";

  if (Object.keys(errors).length) return tooLarge ? { ok: false, errors, tooLarge } : { ok: false, errors };

  const series = s as { speedMph: number[]; inclinePct: number[] };
  const value: TrackedRunUpload = {
    v: 1,
    date: i.date as string,
    startedAt: i.startedAt as string,
    endedAt: i.endedAt as string,
    durationSec: i.durationSec as number,
    distanceMi: i.distanceMi as number,
    inclinePct: i.inclinePct as number,
    climbFt: i.climbFt as number,
    series: { stepSec: 5, speedMph: series.speedMph, inclinePct: series.inclinePct },
    track: (i.track as number[][][]).map((piece) => piece.map((p) => [p[0], p[1], p[2], p[3]] as TrackPoint)),
    fights: (i.fights as UploadFight[]).map((f) => {
      const fight: UploadFight = {
        startSec: f.startSec, endSec: f.endSec, x: f.x, y: f.y, z: f.z, onMap: f.onMap, kills: f.kills, hits: f.hits,
      };
      const foes = cleanFoes((f as unknown as Record<string, unknown>).foes, f.kills);
      if (foes) fight.foes = foes;
      return fight;
    }),
  };
  if (isInt(i.calories)) value.calories = i.calories;
  return { ok: true, value };
}

/**
 * A fight's named kills, sorted, or undefined. Names are optional extras: a malformed list is
 * dropped rather than rejecting the run (a rejected upload would sit in the helper's outbox).
 */
function cleanFoes(raw: unknown, kills: number): Foe[] | undefined {
  if (raw === undefined || !Array.isArray(raw) || raw.length === 0 || raw.length > UPLOAD_LIMITS.foesPerFight) return undefined;
  const ok = raw.every((f) => {
    if (typeof f !== "object" || f === null) return false;
    const { name, n } = f as Record<string, unknown>;
    return typeof name === "string" && name.length >= 1 && name.length <= UPLOAD_LIMITS.foeName && isInt(n) && n >= 1;
  });
  if (!ok) return undefined;
  const foes = (raw as Foe[]).map((f) => ({ name: f.name, n: f.n }));
  if (foes.reduce((s, f) => s + f.n, 0) > kills) return undefined;
  return sortFoes(foes);
}

const inWorld = (x: number, y: number, z: number) =>
  Math.abs(x) <= XY_MAX && Math.abs(y) <= XY_MAX && Math.abs(z) <= Z_MAX;

function validFight(f: unknown, maxT: number): boolean {
  if (typeof f !== "object" || f === null) return false;
  const o = f as Record<string, unknown>;
  if (![o.startSec, o.endSec, o.x, o.y, o.z, o.kills, o.hits].every(isInt)) return false;
  const [start, end, x, y, z, kills, hits] = [o.startSec, o.endSec, o.x, o.y, o.z, o.kills, o.hits] as number[];
  return (
    start >= 0 &&
    end >= start &&
    end <= maxT &&
    inWorld(x, y, z) &&
    kills >= 0 &&
    kills <= COUNT_MAX &&
    hits >= 0 &&
    hits <= COUNT_MAX &&
    typeof o.onMap === "boolean"
  );
}
