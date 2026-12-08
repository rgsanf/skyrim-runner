import { gameToMap } from "./game-map";
import { PLACES } from "./places";
import { ROAD_NETWORK } from "./road-network";
import { milesPerPixel } from "./skyrim-miles";
import type { TrackedInfo, TrackedRunUpload, TrackPoint, UploadFight } from "./tracked-types";
import type { RoadNetwork } from "./types";

type Pt = [number, number];

const UNITS_PER_MILE = 112640;
const UNITS_PER_FOOT = 21.333;

/**
 * Tamriel's default water height in game units: the second float32 of the DNAM subrecord of the
 * Tamriel WRLD record (form id 0x3C) in Skyrim.esm (DNAM = default land height -27000, default
 * water height -14000; Update.esm and SkyrimVR.esm carry the same values). Read directly from
 * "SkyrimVR/Data/Skyrim.esm". The height chart plots feet above this.
 */
export const SEA_LEVEL_Z = -14000;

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

function nearestOnEdge(p: Pt, pts: Pt[]): { pt: Pt; d: number } {
  let best = { pt: pts[0], d: Infinity };
  for (let k = 0; k + 1 < pts.length; k++) {
    const r = projectOnSegment(p, pts[k], pts[k + 1]);
    if (r.d < best.d) best = r;
  }
  return best;
}

/**
 * Direction-aware map matching. A point is a candidate for a road edge when it is within tolPx of
 * the edge and the path's local direction (nearest distinct neighbours either side) is within 30
 * degrees of the road direction there (either way). Within a run of consecutive candidates, the
 * edge most points match (ties: smaller mean distance) takes its stretches of at least minRun points
 * that span at least 8 px along it; the leftover stretches repeat the selection, so a path going
 * straight through a junction snaps onto both edges. Short gaps (< minRun points) between snapped
 * stretches are projected onto the nearer neighbouring edge when within tolPx. All else is untouched.
 * The wide tolerance absorbs the drift of the game-to-map fit.
 */
export function snapToRoads(piece: Pt[], net: RoadNetwork, tolPx = 30, minRun = 3): Pt[] {
  const boxes = edgeBoxes(net);
  const n = piece.length;
  const cands: Candidate[][] = piece.map((p, i) => {
    let lo = i;
    while (lo > 0 && piece[lo][0] === p[0] && piece[lo][1] === p[1]) lo--;
    let hi = i;
    while (hi < n - 1 && piece[hi][0] === p[0] && piece[hi][1] === p[1]) hi++;
    const dx = piece[hi][0] - piece[lo][0];
    const dy = piece[hi][1] - piece[lo][1];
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
        // Beyond an end of the polyline the edge doesn't cover the point; the next edge will.
        const t = ((p[0] - a[0]) * (c[0] - a[0]) + (p[1] - a[1]) * (c[1] - a[1])) / (sl * sl);
        if ((k === 0 && t < 0) || (k === e.points.length - 2 && t > 1)) continue;
        const r = projectOnSegment(p, a, c);
        if (r.d <= tolPx && (!best || r.d < best.d)) best = { edge: ei, pt: r.pt, d: r.d };
      }
      if (best) out.push(best);
    });
    return out;
  });

  const out = piece.map((p) => [p[0], p[1]] as Pt);
  const snapEdge = new Array<number>(n).fill(-1);
  const hit = (q: number, edge: number) => cands[q].find((c) => c.edge === edge);

  const solve = (lo: number, hi: number) => {
    const stats = new Map<number, { n: number; sum: number }>();
    for (let k = lo; k < hi; k++) {
      for (const c of cands[k]) {
        const st = stats.get(c.edge) ?? { n: 0, sum: 0 };
        st.n++;
        st.sum += c.d;
        stats.set(c.edge, st);
      }
    }
    const order = [...stats.entries()].sort((x, y) => y[1].n - x[1].n || x[1].sum / x[1].n - y[1].sum / y[1].n);
    for (const [edge] of order) {
      let snapped = false;
      let k = lo;
      while (k < hi) {
        if (!hit(k, edge)) {
          k++;
          continue;
        }
        let m = k;
        while (m < hi && hit(m, edge)) m++;
        const a = hit(k, edge)!.pt;
        const b = hit(m - 1, edge)!.pt;
        if (m - k >= minRun && Math.hypot(b[0] - a[0], b[1] - a[1]) >= MIN_SPAN_PX) {
          for (let q = k; q < m; q++) {
            out[q] = hit(q, edge)!.pt;
            snapEdge[q] = edge;
          }
          snapped = true;
        }
        k = m;
      }
      if (!snapped) continue;
      // Leftover stretches of candidates choose their own edge.
      let q = lo;
      while (q < hi) {
        if (snapEdge[q] >= 0 || !cands[q].length) {
          q++;
          continue;
        }
        let r = q;
        while (r < hi && snapEdge[r] < 0 && cands[r].length) r++;
        solve(q, r);
        q = r;
      }
      return;
    }
  };

  let i = 0;
  while (i < n) {
    if (!cands[i].length) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && cands[j].length) j++;
    solve(i, j);
    i = j;
  }

  // Short gaps between two snapped stretches follow the nearer neighbouring edge.
  let g = 0;
  while (g < n) {
    if (snapEdge[g] >= 0) {
      g++;
      continue;
    }
    let h = g;
    while (h < n && snapEdge[h] < 0) h++;
    if (g > 0 && h < n && h - g < minRun) {
      const edges = [snapEdge[g - 1], snapEdge[h]];
      for (let q = g; q < h; q++) {
        let best: { pt: Pt; d: number } | null = null;
        for (const e of edges) {
          const r = nearestOnEdge(piece[q], net.edges[e].points);
          if (!best || r.d < best.d) best = r;
        }
        if (best && best.d <= tolPx) out[q] = best.pt;
      }
    }
    g = h;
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
 * A fight's marker goes on the road-snapped pixel of the track point nearest its start in time
 * (within 5 s), so it sits on the drawn path; with no such point it uses the raw game position.
 * snapToRoads returns one point per input point, so `snapped` lines up with `track` by index.
 */
function fightPx(f: UploadFight, track: TrackPoint[][], snapped: Pt[][], pathPx: Pt[][]): Pt {
  let best: Pt | null = null;
  let bestDt = FIGHT_MATCH_SEC + 1;
  track.forEach((piece, a) =>
    piece.forEach((p, b) => {
      const dt = Math.abs(p[0] - f.startSec);
      if (dt < bestDt) {
        bestDt = dt;
        best = snapped[a][b];
      }
    }),
  );
  if (!best) return gameToMap(f.x, f.y);
  // The drawn path is simplified (up to 1 px off the snapped points), so land on the drawn line.
  let on: { pt: Pt; d: number } | null = null;
  for (const piece of pathPx) {
    for (let k = 0; k + 1 < piece.length; k++) {
      const r = projectOnSegment(best, piece[k], piece[k + 1]);
      if (!on || r.d < on.d) on = r;
    }
  }
  return on && on.d <= 3 ? [round1(on.pt[0]), round1(on.pt[1])] : best;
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
      px: f.onMap ? fightPx(f, u.track, snapped, pathPx) : null,
      kills: f.kills,
      hits: f.hits,
    })),
    fightSec: u.fights.reduce((s, f) => s + (f.endSec - f.startSec), 0),
    kills: u.fights.reduce((s, f) => s + f.kills, 0),
    hits: u.fights.reduce((s, f) => s + f.hits, 0),
  };
}
