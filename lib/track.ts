import { runFoes } from "./foes";
import { gameToMap } from "./game-map";
import { PLACES } from "./places";
import { milesPerPixel } from "./skyrim-miles";
import { GAME_PATH_TOL, type TrackedInfo, type TrackedRunUpload, type TrackPoint, type UploadFight } from "./tracked-types";

type Pt = [number, number];

const UNITS_PER_FOOT = 21.333;

/**
 * Tamriel's default water height in game units: the second float32 of the DNAM subrecord of the
 * Tamriel WRLD record (form id 0x3C) in Skyrim.esm (DNAM = default land height -27000, default
 * water height -14000; Update.esm and SkyrimVR.esm carry the same values). Read directly from
 * "SkyrimVR/Data/Skyrim.esm". The height chart plots feet above this.
 */
export const SEA_LEVEL_Z = -14000;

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

/** Pieces of a path in game units carried onto the map-unit frame by the game-to-map fit. */
const onMapUnits = (pieces: Pt[][]): Pt[][] => pieces.map((piece) => piece.map(([x, y]) => gameToMap(x, y)));

/**
 * Places whose icon box (expanded 6 map units) the path, in game units, touches once carried onto
 * the map-unit frame, in order of first passing, no consecutive repeats. Segments are tested, not
 * just vertices, so it also works on simplified paths.
 */
export function townsPassed(pathGame: Pt[][]): string[] {
  const pieces = onMapUnits(pathGame);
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

/** Story miles along a path in map units: its length times the miles per map unit fitted to the province's road distances. */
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
 * Where the game's fight ended, in game units: the recorded track point nearest its end in time
 * (within 5 s), or, with no such point (the run went indoors as it ended), where it began. A
 * fight's marker goes here when the track has no point while its belt stood still.
 */
function fightEnd(f: UploadFight, track: TrackPoint[][]): Pt {
  let best: Pt | null = null;
  let bestDt = FIGHT_MATCH_SEC + 1;
  for (const piece of track) {
    for (const [t, x, y] of piece) {
      const dt = Math.abs(t - f.endSec);
      if (dt < bestDt) {
        bestDt = dt;
        best = [x, y];
      }
    }
  }
  return best ?? [f.x, f.y];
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

type Span = [number, number];

/**
 * The stretches the belt stood still, in seconds from the start: runs of readings at 0, each
 * held for its step, and, when combat with a kill goes on past the last reading, from there to
 * its end.
 */
function beltStops(series: TrackedRunUpload["series"], killFights: UploadFight[]): Span[] {
  const step = series.stepSec;
  const stops: Span[] = [];
  series.speedMph.forEach((mph, k) => {
    if (mph > 0) return;
    const last = stops[stops.length - 1];
    if (last && last[1] === k * step) last[1] += step;
    else stops.push([k * step, (k + 1) * step]);
  });
  const end = series.speedMph.length * step;
  const lastFightEnd = killFights.reduce((e, f) => Math.max(e, f.endSec), 0);
  if (lastFightEnd > end) {
    const last = stops[stops.length - 1];
    if (last && last[1] === end) last[1] = lastFightEnd;
    else stops.push([end, lastFightEnd]);
  }
  return stops;
}

/**
 * The stretches of the track recorded while the belt stood still in any of the stops, in game
 * units, as recorded.
 */
function stretchesIn(pieces: TrackPoint[][], stops: Span[]): Pt[][] {
  const out: Pt[][] = [];
  for (const piece of pieces) {
    let cur: Pt[] | null = null;
    for (const [t, x, y] of piece) {
      if (stops.some(([from, to]) => t >= from && t <= to)) (cur ??= []).push([x, y]);
      else if (cur) {
        out.push(cur);
        cur = null;
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

/**
 * Where a fight's marker goes, in game units: in the middle of the ground the fight covered, the
 * point on its stretch of path (walked while its belt stood still, simplified as it is drawn)
 * nearest the middle of that stretch's x and y extent. Not the middle in time: a fight that ran
 * off and stood a while is marked halfway along where it ran. A fight over two stops (the belt ran
 * a while between them) is marked in the stop whose stretch reaches widest, as the middle of both
 * falls on the path run between them. With no track while the belt stood still, where the game's
 * last fight in it ended. A fight whose last combat began off the map has no marker.
 */
function fightMarker(last: UploadFight, pieces: TrackPoint[][], stops: Span[]): Pt | null {
  if (!last.onMap) return null;
  let widest: { stretches: Pt[][]; mid: Pt; size: number } | null = null;
  for (const stop of stops) {
    const stretches = stretchesIn(pieces, [stop]).map((p) => simplify(p, GAME_PATH_TOL));
    const pts = stretches.flat();
    if (pts.length === 0) continue;
    const [x0, x1] = [Math.min(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[0]))];
    const [y0, y1] = [Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[1]))];
    const size = Math.hypot(x1 - x0, y1 - y0);
    if (!widest || size > widest.size) widest = { stretches, mid: [(x0 + x1) / 2, (y0 + y1) / 2], size };
  }
  if (!widest) return fightEnd(last, pieces);
  const { stretches, mid } = widest;
  const first = stretches[0][0];
  let best: { pt: Pt; d: number } = { pt: first, d: Math.hypot(mid[0] - first[0], mid[1] - first[1]) };
  for (const s of stretches) {
    for (let k = 0; k + 1 < s.length; k++) {
      const p = projectOnSegment(mid, s[k], s[k + 1]);
      if (p.d < best.d) best = p;
    }
  }
  return [Math.round(best.pt[0]), Math.round(best.pt[1])];
}

const overlap = (s: Span, f: { startSec: number; endSec: number }) => Math.min(s[1], f.endSec) > Math.max(s[0], f.startSec);

/**
 * The run's fights as the runner has them: the belt stopped to get off and swing a weight, for
 * combat with a kill. One fight is a belt stop with the game's combat in it, the whole stop, from
 * the belt stopping to it starting again; a stop holding two of the game's fights is one fight,
 * and one of the game's fights across two stops makes them one. Combat with a kill while the belt
 * kept moving throughout is no fight. The stops with no fight in them are the run's pauses.
 */
function fightsByStop(u: TrackedRunUpload, pieces: TrackPoint[][]): { fights: TrackedInfo["fights"]; pauses: Span[]; stops: Span[] } {
  const killFights = u.fights.filter((f) => f.kills >= 1);
  const stops = beltStops(u.series, killFights);
  // Stops and fights joined wherever they overlap: stops 0..n-1, fights n.. (union-find).
  const parent = [...stops, ...killFights].map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])));
  killFights.forEach((f, j) => {
    stops.forEach((s, i) => {
      if (overlap(s, f)) parent[root(stops.length + j)] = root(i);
    });
  });
  const groups = new Map<number, { stops: Span[]; fights: UploadFight[] }>();
  stops.forEach((s, i) => {
    const g = groups.get(root(i)) ?? { stops: [], fights: [] };
    g.stops.push(s);
    groups.set(root(i), g);
  });
  killFights.forEach((f, j) => groups.get(root(stops.length + j))?.fights.push(f));
  const fights: TrackedInfo["fights"] = [];
  const pauses: Span[] = [];
  for (const g of groups.values()) {
    if (g.fights.length === 0) {
      pauses.push(...g.stops);
      continue;
    }
    const last = g.fights.reduce((a, f) => (f.endSec > a.endSec ? f : a));
    fights.push({
      startSec: g.stops[0][0],
      endSec: g.stops[g.stops.length - 1][1],
      game: fightMarker(last, pieces, g.stops),
      stopSec: g.stops.reduce((sum, s) => sum + s[1] - s[0], 0),
      kills: g.fights.reduce((sum, f) => sum + f.kills, 0),
      hits: g.fights.reduce((sum, f) => sum + f.hits, 0),
      ...(g.fights.some((f) => f.foes) && { foes: runFoes(g.fights).foes }),
    });
  }
  fights.sort((a, b) => a.startSec - b.startSec);
  pauses.sort((a, b) => a[0] - b[0]);
  return { fights, pauses, stops };
}

/**
 * The path walked while the belt stood still (in fights, mostly: moving in the game off the
 * belt), in game units, simplified as the drawn path is. A stop where the path stood still too
 * leaves nothing.
 */
function pathWhileStopped(pieces: TrackPoint[][], stops: Span[]): Pt[][] {
  return stretchesIn(pieces, stops)
    .map((p) => simplify(p, GAME_PATH_TOL))
    .filter((p) => p.some(([x, y]) => x !== p[0][0] || y !== p[0][1]));
}


export function deriveTrackedInfo(u: TrackedRunUpload): TrackedInfo {
  // The map draws the path everywhere it really went: no road matching, and through fights too,
  // so a chase is drawn across whatever ground it covered.
  const joined = joinPieces(u.track);
  const pieces = joined.map((piece) => piece.map((p): Pt => [p[1], p[2]]));
  const pathGame = pieces.map((piece) => simplify(piece, GAME_PATH_TOL)).filter((p) => p.length >= 2);
  // Combat with no kill (enemies that fled, or only seen) isn't shown, nor a kill made while the
  // belt kept moving throughout, which leaves no fight time, kills or hits behind.
  const { fights, pauses, stops } = fightsByStop(u, joined);
  return {
    startedAt: u.startedAt,
    endedAt: u.endedAt,
    climbFt: u.climbFt,
    skyrimClimbFt: skyrimClimbFt(u.track),
    storyMi: storyMiles(onMapUnits(pieces)),
    pathGame,
    pathStopped: pathWhileStopped(joined, stops),
    fights,
    fightStopSec: fights.reduce((s, f) => s + (f.stopSec ?? 0), 0),
    pauses,
    topSpeedMph: u.series.speedMph.reduce((top, v) => Math.max(top, v), 0),
    kills: fights.reduce((s, f) => s + f.kills, 0),
    hits: fights.reduce((s, f) => s + f.hits, 0),
  };
}
