import { gameToMap } from "./game-map";
import { PLACES } from "./places";
import { ROAD_NETWORK } from "./road-network";
import { milesPerPixel } from "./skyrim-miles";
import type { TrackedInfo, TrackedRunUpload, TrackPoint } from "./tracked-types";
import type { RoadNetwork } from "./types";

type Pt = [number, number];

const UNITS_PER_MILE = 112640;
const UNITS_PER_FOOT = 21.333;

const round1 = (v: number) => Math.round(v * 10) / 10;

export function piecesToPixels(track: TrackPoint[][]): Pt[][] {
  return track.map((piece) => piece.map((p) => gameToMap(p[1], p[2])));
}

function projectOnSegment(p: Pt, a: Pt, b: Pt): { pt: Pt; d: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  const pt: Pt = [a[0] + t * dx, a[1] + t * dy];
  return { pt, d: Math.hypot(p[0] - pt[0], p[1] - pt[1]) };
}

const bboxCache = new WeakMap<RoadNetwork, [number, number, number, number][]>();

function edgeBoxes(net: RoadNetwork) {
  let boxes = bboxCache.get(net);
  if (!boxes) {
    boxes = net.edges.map((e) => {
      const xs = e.points.map((p) => p[0]);
      const ys = e.points.map((p) => p[1]);
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    });
    bboxCache.set(net, boxes);
  }
  return boxes;
}

const COS_MAX_TURN = Math.cos((30 * Math.PI) / 180);
const MIN_SPAN_PX = 8;

interface Candidate {
  edge: number;
  pt: Pt;
  d: number;
}

/**
 * Direction-aware map matching. A point is a candidate for a road edge when it is within tolPx of
 * the edge and the path's local direction (previous -> next point) is within 30 degrees of the road
 * direction there (either way). Runs of at least minRun consecutive candidates that all match one
 * edge, and whose projections span at least 8 px along it, snap onto that edge; everything else
 * keeps its position. The wide tolerance absorbs the drift of the game-to-map fit.
 */
export function snapToRoads(piece: Pt[], net: RoadNetwork, tolPx = 30, minRun = 3): Pt[] {
  const boxes = edgeBoxes(net);
  const cands: Candidate[][] = piece.map((p, i) => {
    const prev = piece[Math.max(0, i - 1)];
    const next = piece[Math.min(piece.length - 1, i + 1)];
    const dx = next[0] - prev[0];
    const dy = next[1] - prev[1];
    const dl = Math.hypot(dx, dy);
    if (dl === 0) return [];
    const out: Candidate[] = [];
    net.edges.forEach((e, ei) => {
      const b = boxes[ei];
      if (p[0] < b[0] - tolPx || p[0] > b[2] + tolPx || p[1] < b[1] - tolPx || p[1] > b[3] + tolPx) return;
      let best: Candidate | null = null;
      for (let k = 0; k + 1 < e.points.length; k++) {
        const a = e.points[k];
        const c = e.points[k + 1];
        const sl = Math.hypot(c[0] - a[0], c[1] - a[1]);
        if (sl === 0) continue;
        if (Math.abs((dx * (c[0] - a[0]) + dy * (c[1] - a[1])) / (dl * sl)) < COS_MAX_TURN) continue;
        const r = projectOnSegment(p, a, c);
        if (r.d <= tolPx && (!best || r.d < best.d)) best = { edge: ei, pt: r.pt, d: r.d };
      }
      if (best) out.push(best);
    });
    return out;
  });

  const out = piece.map((p) => [p[0], p[1]] as Pt);
  let i = 0;
  while (i < piece.length) {
    if (!cands[i].length) {
      i++;
      continue;
    }
    let j = i;
    while (j < piece.length && cands[j].length) j++;
    // Pick the edge most of the run matches; ties go to the smaller mean distance.
    const stats = new Map<number, { n: number; sum: number }>();
    for (let k = i; k < j; k++) {
      for (const c of cands[k]) {
        const st = stats.get(c.edge) ?? { n: 0, sum: 0 };
        st.n++;
        st.sum += c.d;
        stats.set(c.edge, st);
      }
    }
    let edge = -1;
    let bestN = 0;
    let bestMean = Infinity;
    for (const [e, st] of stats) {
      const mean = st.sum / st.n;
      if (st.n > bestN || (st.n === bestN && mean < bestMean)) {
        edge = e;
        bestN = st.n;
        bestMean = mean;
      }
    }
    // Snap each stretch of consecutive points matching the chosen edge that is long enough.
    let k = i;
    while (k < j) {
      const hit = (q: number) => cands[q].find((c) => c.edge === edge);
      if (!hit(k)) {
        k++;
        continue;
      }
      let m = k;
      while (m < j && hit(m)) m++;
      const a = hit(k)!.pt;
      const b = hit(m - 1)!.pt;
      if (m - k >= minRun && Math.hypot(b[0] - a[0], b[1] - a[1]) >= MIN_SPAN_PX) {
        for (let q = k; q < m; q++) out[q] = hit(q)!.pt;
      }
      k = m;
    }
    i = j;
  }
  return out;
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

export function inGameMiles(track: TrackPoint[][]): number {
  let units = 0;
  for (const piece of track) {
    for (let i = 1; i < piece.length; i++) {
      units += Math.hypot(piece[i][1] - piece[i - 1][1], piece[i][2] - piece[i - 1][2], piece[i][3] - piece[i - 1][3]);
    }
  }
  return units / UNITS_PER_MILE;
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

export function heightProfile(track: TrackPoint[][], maxPoints = 300): { tSec: number; ft: number }[] {
  const all = track.flat();
  const stride = Math.max(1, Math.ceil(all.length / maxPoints));
  const out: { tSec: number; ft: number }[] = [];
  for (let i = 0; i < all.length; i += stride) out.push({ tSec: all[i][0], ft: all[i][3] / UNITS_PER_FOOT });
  return out;
}

export function deriveTrackedInfo(u: TrackedRunUpload): TrackedInfo {
  const snapped = piecesToPixels(u.track).map((p) => snapToRoads(p, ROAD_NETWORK));
  const pathPx = snapped
    .map((p) => simplify(p).map((pt): Pt => [round1(pt[0]), round1(pt[1])]))
    .filter((p) => p.length >= 2);
  return {
    startedAt: u.startedAt,
    endedAt: u.endedAt,
    climbFt: u.climbFt,
    skyrimClimbFt: skyrimClimbFt(u.track),
    inGameMi: inGameMiles(u.track),
    storyMi: storyMiles(snapped),
    pathPx,
    fights: u.fights.map((f) => ({
      startSec: f.startSec,
      endSec: f.endSec,
      px: f.onMap ? gameToMap(f.x, f.y) : null,
      kills: f.kills,
      hits: f.hits,
    })),
    fightSec: u.fights.reduce((s, f) => s + (f.endSec - f.startSec), 0),
    kills: u.fights.reduce((s, f) => s + f.kills, 0),
    hits: u.fights.reduce((s, f) => s + f.hits, 0),
  };
}
