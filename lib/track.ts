import { gameToMap } from "./game-map";
import { PLACES } from "./places";
import { matchPiece } from "./road-match";
import { milesPerPixel } from "./skyrim-miles";
import type { TrackedInfo, TrackedRunUpload, TrackPoint, UploadFight } from "./tracked-types";

type Pt = [number, number];

const UNITS_PER_FOOT = 21.333;

/**
 * Tamriel's default water height in game units: the second float32 of the DNAM subrecord of the
 * Tamriel WRLD record (form id 0x3C) in Skyrim.esm (DNAM = default land height -27000, default
 * water height -14000; Update.esm and SkyrimVR.esm carry the same values). Read directly from
 * "SkyrimVR/Data/Skyrim.esm". The height chart plots feet above this.
 */
export const SEA_LEVEL_Z = -14000;

const round1 = (v: number) => Math.round(v * 10) / 10;

function projectOnSegment(p: Pt, a: Pt, b: Pt): { pt: Pt; d: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  const pt: Pt = [a[0] + t * dx, a[1] + t * dy];
  return { pt, d: Math.hypot(p[0] - pt[0], p[1] - pt[1]) };
}

/** Douglas-Peucker (iterative). */
export function simplify(piece: Pt[], tolPx = 1): Pt[] {
  if (piece.length < 3) return piece.map((p) => [p[0], p[1]]);
  const keep = new Array<boolean>(piece.length).fill(false);
  keep[0] = keep[piece.length - 1] = true;
  const stack: [number, number][] = [[0, piece.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let maxD = -1;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = projectOnSegment(piece[i], piece[s], piece[e]).d;
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > tolPx) {
      keep[idx] = true;
      stack.push([s, idx], [idx, e]);
    }
  }
  return piece.filter((_, i) => keep[i]).map((p) => [p[0], p[1]]);
}

/** Entry parameter t in [0,1] where segment a->b first meets the box, or null (Liang-Barsky). */
function segmentBoxEntry(a: Pt, b: Pt, box: [number, number, number, number]): number | null {
  let t0 = 0;
  let t1 = 1;
  const d = [b[0] - a[0], b[1] - a[1]];
  const p = [-d[0], d[0], -d[1], d[1]];
  const q = [a[0] - box[0], box[2] - a[0], a[1] - box[1], box[3] - a[1]];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return null;
    } else {
      const r = q[i] / p[i];
      if (p[i] < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
      if (t0 > t1) return null;
    }
  }
  return t0;
}

/**
 * Places whose icon box (expanded 6 px) the path touches, in order of first passing, no
 * consecutive repeats. Segments are tested, not just vertices, so it also works on simplified paths.
 */
export function townsPassed(pieces: Pt[][]): string[] {
  const pad = 6;
  const boxes = PLACES.map((p) => ({
    id: p.id,
    box: [p.box[0] - pad, p.box[1] - pad, p.box[2] + pad, p.box[3] + pad] as [number, number, number, number],
  }));
  const out: string[] = [];
  const push = (id: string) => {
    if (out[out.length - 1] !== id) out.push(id);
  };
  for (const piece of pieces) {
    for (let i = 0; i < piece.length; i++) {
      const a = piece[i];
      const b = piece[i + 1] ?? piece[i];
      const hits: { id: string; t: number }[] = [];
      for (const bx of boxes) {
        const t = segmentBoxEntry(a, b, bx.box);
        if (t !== null) hits.push({ id: bx.id, t });
      }
      hits.sort((h, k) => h.t - k.t);
      hits.forEach((h) => push(h.id));
    }
  }
  return out;
}

export function storyMiles(pieces: Pt[][]): number {
  let px = 0;
  for (const piece of pieces) {
    for (let i = 1; i < piece.length; i++) px += Math.hypot(piece[i][0] - piece[i - 1][0], piece[i][1] - piece[i - 1][1]);
  }
  return px * milesPerPixel();
}

/** Centered moving average over up to `win` samples (shrinks at the ends). */
function smoothZ(piece: TrackPoint[], win = 5): number[] {
  const h = Math.floor(win / 2);
  return piece.map((_, i) => {
    const lo = Math.max(0, i - h);
    const hi = Math.min(piece.length - 1, i + h);
    let s = 0;
    for (let k = lo; k <= hi; k++) s += piece[k][3];
    return s / (hi - lo + 1);
  });
}

export function skyrimClimbFt(track: TrackPoint[][]): number {
  let up = 0;
  for (const piece of track) {
    const z = smoothZ(piece);
    for (let i = 1; i < z.length; i++) if (z[i] > z[i - 1]) up += z[i] - z[i - 1];
  }
  return up / UNITS_PER_FOOT;
}

/** Height above sea level in feet, thinned to at most `maxPoints` samples. */
export function heightProfile(track: TrackPoint[][], maxPoints = 300): { tSec: number; ft: number }[] {
  const all = track.flat();
  const stride = Math.max(1, Math.ceil(all.length / maxPoints));
  const out: { tSec: number; ft: number }[] = [];
  for (let i = 0; i < all.length; i += stride) out.push({ tSec: all[i][0], ft: (all[i][3] - SEA_LEVEL_Z) / UNITS_PER_FOOT });
  return out;
}

const FIGHT_MATCH_SEC = 5;

/**
 * A fight's marker goes on the drawn position of the track point nearest its start in time
 * (within 5 s), so it sits on the drawn path; with no such point it uses the raw game position.
 * matchPiece returns one drawn position per input point, so `drawnAt` lines up with `track` by index.
 */
function fightPx(f: UploadFight, track: TrackPoint[][], drawnAt: Pt[][], pathPx: Pt[][]): Pt {
  let best: Pt | null = null;
  let bestDt = FIGHT_MATCH_SEC + 1;
  track.forEach((piece, a) =>
    piece.forEach((p, b) => {
      const dt = Math.abs(p[0] - f.startSec);
      if (dt < bestDt) {
        bestDt = dt;
        best = drawnAt[a][b];
      }
    }),
  );
  if (!best) return gameToMap(f.x, f.y);
  // The stored path is simplified and its corners rounded, so land on the stored line.
  let on: { pt: Pt; d: number } | null = null;
  for (const piece of pathPx) {
    for (let k = 0; k + 1 < piece.length; k++) {
      const r = projectOnSegment(best, piece[k], piece[k + 1]);
      if (!on || r.d < on.d) on = r;
    }
  }
  return on && on.d <= 3 ? [round1(on.pt[0]), round1(on.pt[1])] : best;
}

const JOIN_PX = 12; // a piece that picks up within this distance of where the last stopped continues its line

/**
 * The track's pieces as stretches to draw: a piece that picks up where the last one stopped (the
 * game's samples paused a moment, or a door led back out where it went in) continues the same
 * line, so only a real jump (fast travel, a far exit) starts a new one.
 */
function joinPieces(track: TrackPoint[][]): TrackPoint[][] {
  const out: TrackPoint[][] = [];
  for (const piece of track) {
    if (piece.length === 0) continue;
    const last = out[out.length - 1];
    if (last) {
      const [ax, ay] = gameToMap(last[last.length - 1][1], last[last.length - 1][2]);
      const [bx, by] = gameToMap(piece[0][1], piece[0][2]);
      if (Math.hypot(bx - ax, by - ay) <= JOIN_PX) {
        out[out.length - 1] = [...last, ...piece];
        continue;
      }
    }
    out.push(piece);
  }
  return out;
}

/**
 * Seconds the belt stood still inside the given fights, from the speed series (one sample per
 * step, held for the step). Overlapping fights count once; past the series' end the belt has stopped.
 */
function beltStoppedSec(series: TrackedRunUpload["series"], fights: { startSec: number; endSec: number }[]): number {
  const spans: [number, number][] = [];
  for (const f of [...fights].sort((a, b) => a.startSec - b.startSec)) {
    const last = spans[spans.length - 1];
    if (last && f.startSec <= last[1]) last[1] = Math.max(last[1], f.endSec);
    else spans.push([f.startSec, f.endSec]);
  }
  const step = series.stepSec;
  const seriesEnd = series.speedMph.length * step;
  let sec = 0;
  for (const [a, b] of spans) {
    for (let k = Math.max(0, Math.floor(a / step)); k * step < Math.min(b, seriesEnd); k++) {
      if (series.speedMph[k] <= 0) sec += Math.min(b, (k + 1) * step) - Math.max(a, k * step);
    }
    sec += Math.max(0, b - Math.max(a, seriesEnd));
  }
  return Math.round(sec);
}

/**
 * Game units a simplified game path may stray from the recorded one: two pixels of the realistic
 * map at full resolution (lib/satellite-view.json), inside the drawn line's half-width, while
 * keeping the run list (which carries every run's path) small.
 */
const GAME_PATH_TOL = 16;

/**
 * A piece's recorded positions in game units, held still through fights as the paper path is
 * (lib/road-match.ts): points strictly inside a fight's time window are dropped, never the first.
 */
function gameLine(piece: TrackPoint[], fights: { startSec: number; endSec: number }[]): Pt[] {
  return piece
    .filter((p, i) => i === 0 || !fights.some((f) => p[0] > f.startSec && p[0] < f.endSec))
    .map((p): Pt => [p[1], p[2]]);
}

export function deriveTrackedInfo(u: TrackedRunUpload): TrackedInfo {
  // Every uploaded fight holds the line still while it lasts, kill or not (lib/road-match.ts).
  const pieces = joinPieces(u.track);
  const matched = pieces.map((piece) => matchPiece(piece, u.fights));
  const lines = matched.map((m) => m.line);
  const pathPx = lines
    .map((l) => simplify(l, 0.5).map((pt): Pt => [round1(pt[0]), round1(pt[1])]))
    .filter((p) => p.length >= 2);
  // The realistic map draws the path where it really went: the same pieces, no road matching.
  const pathGame = pieces.map((piece) => simplify(gameLine(piece, u.fights), GAME_PATH_TOL)).filter((p) => p.length >= 2);
  // A fight is a stop with a kill: combat with none (enemies that fled, or only seen) isn't shown.
  const fights = u.fights.filter((f) => f.kills >= 1);
  return {
    startedAt: u.startedAt,
    endedAt: u.endedAt,
    climbFt: u.climbFt,
    skyrimClimbFt: skyrimClimbFt(u.track),
    storyMi: storyMiles(lines),
    pathPx,
    pathGame,
    fights: fights.map((f) => ({
      startSec: f.startSec,
      endSec: f.endSec,
      px: f.onMap ? fightPx(f, pieces, matched.map((m) => m.pointPx), pathPx) : null,
      game: f.onMap ? [f.x, f.y] : null,
      kills: f.kills,
      hits: f.hits,
      ...(f.foes && { foes: f.foes }),
    })),
    fightSec: fights.reduce((s, f) => s + (f.endSec - f.startSec), 0),
    fightStopSec: beltStoppedSec(u.series, fights),
    kills: fights.reduce((s, f) => s + f.kills, 0),
    hits: fights.reduce((s, f) => s + f.hits, 0),
  };
}
