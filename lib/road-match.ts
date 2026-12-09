import { gameToMap } from "./game-map";
import { ROAD_NETWORK } from "./road-network";
import type { TrackPoint } from "./tracked-types";
import type { RoadNetwork } from "./types";

type Pt = [number, number];

/*
 * Draws a run's path on the paper map: on the printed road wherever the runner followed one, and
 * as their real (smoothed) path where they left it. Road-or-not is decided over whole stretches by
 * a hidden Markov model (Viterbi) over positions on the roads plus an "off-road" state, so the line
 * can't flip between the two from one point to the next. Design:
 * docs/superpowers/specs/2026-12-08-route-lines-foes-and-trims-design.md, section 1.
 * Distances are map px.
 */
const CANDIDATE_PX = 45; // a road counts as a candidate within this distance
const SIGMA_PX = 15; // the game-to-map fit and the art put the runner ~16 px off the printed road
const OFF_ROAD_PX = 25; // off-road scores like a road this far away
const HEADING_WEIGHT = 3; // penalty for crossing a road rather than following it
const HEADING_WINDOW_PX = 8; // heading over +-this much travel; none while standing
const DETOUR_PX = 8; // road distance vs straight distance between steps, per unit of score
const SWITCH_COST = 6; // stepping onto or off a road
const SMOOTH_SIGMA = 1.5; // off-road smoothing, in samples
const SMOOTH_HALF = 4; // samples either side
const SHIFT_POINTS = 5; // an off-road stretch eases from/to the road over this many points
const SPUR_RETURN_PX = 2.5; // an out-and-back comes back this close...
const SPUR_TRAVEL_PX = 45; // ...within this much travel...
const SPUR_AWAY_PX = 4; // ...after going further away than this
const CHAIKIN_PASSES = 3;
const MIN_SPACING_PX = 1; // points closer than this to the previous one are dropped before rounding

interface Edge {
  pts: Pt[];
  cum: number[]; // arc length at each point
  len: number;
  a: number; // node indexes
  b: number;
  box: [number, number, number, number];
}

interface Net {
  edges: Edge[];
  n: number;
  dist: Float64Array; // n x n road distance between nodes
  prevNode: Int32Array; // for each source, the node before v on the shortest path (-1: none)
  prevEdge: Int32Array; // and the edge that leads from it to v
}

const netCache = new WeakMap<RoadNetwork, Net>();

function prepare(net: RoadNetwork): Net {
  const cached = netCache.get(net);
  if (cached) return cached;
  const index = new Map(net.nodes.map((nd, i) => [nd.id, i]));
  const n = net.nodes.length;
  const edges: Edge[] = net.edges.map((e) => {
    const pts = e.points.map((p): Pt => [p[0], p[1]]);
    const cum = [0];
    for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return {
      pts,
      cum,
      len: cum[cum.length - 1],
      a: index.get(e.a) ?? -1,
      b: index.get(e.b) ?? -1,
      box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    };
  });
  const dist = new Float64Array(n * n).fill(Infinity);
  const prevNode = new Int32Array(n * n).fill(-1);
  const prevEdge = new Int32Array(n * n).fill(-1);
  for (let src = 0; src < n; src++) {
    // Dijkstra over a few dozen nodes: the simple O(n^2) form is plenty.
    const row = src * n;
    const done = new Uint8Array(n);
    dist[row + src] = 0;
    for (;;) {
      let u = -1;
      for (let v = 0; v < n; v++) if (!done[v] && dist[row + v] < Infinity && (u < 0 || dist[row + v] < dist[row + u])) u = v;
      if (u < 0) break;
      done[u] = 1;
      edges.forEach((e, ei) => {
        const v = e.a === u ? e.b : e.b === u ? e.a : -1;
        if (v < 0 || done[v]) return;
        const d = dist[row + u] + e.len;
        if (d < dist[row + v]) {
          dist[row + v] = d;
          prevNode[row + v] = u;
          prevEdge[row + v] = ei;
        }
      });
    }
  }
  const out = { edges, n, dist, prevNode, prevEdge };
  netCache.set(net, out);
  return out;
}

interface Candidate {
  edge: number;
  s: number; // arc length along the edge
  d: number; // distance from the point
  pt: Pt;
  tx: number; // unit direction of the road there
  ty: number;
}

function candidates(p: Pt, net: Net): Candidate[] {
  const out: Candidate[] = [];
  net.edges.forEach((e, ei) => {
    const [x0, y0, x1, y1] = e.box;
    if (p[0] < x0 - CANDIDATE_PX || p[0] > x1 + CANDIDATE_PX || p[1] < y0 - CANDIDATE_PX || p[1] > y1 + CANDIDATE_PX) return;
    let best: Candidate | null = null;
    for (let k = 0; k + 1 < e.pts.length; k++) {
      const a = e.pts[k];
      const b = e.pts[k + 1];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const l2 = dx * dx + dy * dy;
      if (l2 === 0) continue;
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
      const pt: Pt = [a[0] + t * dx, a[1] + t * dy];
      const d = Math.hypot(p[0] - pt[0], p[1] - pt[1]);
      if (d <= CANDIDATE_PX && (!best || d < best.d)) {
        const l = Math.sqrt(l2);
        best = { edge: ei, s: e.cum[k] + t * l, d, pt, tx: dx / l, ty: dy / l };
      }
    }
    if (best) out.push(best);
  });
  return out;
}

/** The road distance between two positions on the network. */
function roadDistance(c1: Candidate, c2: Candidate, net: Net): number {
  if (c1.edge === c2.edge) return Math.abs(c2.s - c1.s);
  const e1 = net.edges[c1.edge];
  const e2 = net.edges[c2.edge];
  let best = Infinity;
  for (const [n1, d1] of [[e1.a, c1.s], [e1.b, e1.len - c1.s]]) {
    for (const [n2, d2] of [[e2.a, c2.s], [e2.b, e2.len - c2.s]]) {
      if (n1 < 0 || n2 < 0) continue;
      best = Math.min(best, d1 + net.dist[n1 * net.n + n2] + d2);
    }
  }
  return best;
}

/** The point at arc length s along an edge. */
function pointAt(e: Edge, s: number): Pt {
  const t = Math.max(0, Math.min(e.len, s));
  let k = 0;
  while (k < e.cum.length - 2 && e.cum[k + 1] < t) k++;
  const seg = e.cum[k + 1] - e.cum[k];
  const f = seg === 0 ? 0 : (t - e.cum[k]) / seg;
  return [e.pts[k][0] + f * (e.pts[k + 1][0] - e.pts[k][0]), e.pts[k][1] + f * (e.pts[k + 1][1] - e.pts[k][1])];
}

/** The road's own shape from arc length s1 to s2 along one edge, both ends included. */
function along(e: Edge, s1: number, s2: number): Pt[] {
  const out: Pt[] = [pointAt(e, s1)];
  if (s2 >= s1) for (let k = 0; k < e.cum.length; k++) if (e.cum[k] > s1 && e.cum[k] < s2) out.push(e.pts[k]);
  if (s2 < s1) for (let k = e.cum.length - 1; k >= 0; k--) if (e.cum[k] < s1 && e.cum[k] > s2) out.push(e.pts[k]);
  out.push(pointAt(e, s2));
  return out;
}

/** The drawn road between two positions: along one edge, or through junctions by the shortest road. */
function roadBetween(c1: Candidate, c2: Candidate, net: Net): Pt[] {
  if (c1.edge === c2.edge) return along(net.edges[c1.edge], c1.s, c2.s);
  const e1 = net.edges[c1.edge];
  const e2 = net.edges[c2.edge];
  let best: { d: number; n1: number; s1: number; n2: number; s2: number } | null = null;
  for (const [n1, d1, s1] of [[e1.a, c1.s, 0], [e1.b, e1.len - c1.s, e1.len]]) {
    for (const [n2, d2, s2] of [[e2.a, c2.s, 0], [e2.b, e2.len - c2.s, e2.len]]) {
      if (n1 < 0 || n2 < 0) continue;
      const d = d1 + net.dist[n1 * net.n + n2] + d2;
      if (!best || d < best.d) best = { d, n1, s1, n2, s2 };
    }
  }
  if (!best || best.d === Infinity) return [c1.pt, c2.pt];
  const out = along(e1, c1.s, best.s1);
  // Node path n1 -> n2, rebuilt backwards from n2.
  const hops: { edge: number; from: number }[] = [];
  for (let v = best.n2; v !== best.n1; ) {
    const u = net.prevNode[best.n1 * net.n + v];
    hops.push({ edge: net.prevEdge[best.n1 * net.n + v], from: u });
    v = u;
  }
  for (const h of hops.reverse()) {
    const e = net.edges[h.edge];
    out.push(...(e.a === h.from ? along(e, 0, e.len) : along(e, e.len, 0)).slice(1));
  }
  out.push(...along(e2, best.s2, c2.s).slice(1));
  return out;
}

/** Unit heading over +-HEADING_WINDOW_PX of travel at each point, or null while standing. */
function headings(pts: Pt[]): ([number, number] | null)[] {
  const n = pts.length;
  const cum = [0];
  for (let k = 1; k < n; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
  const out: ([number, number] | null)[] = [];
  let lo = 0;
  let hi = 0;
  for (let i = 0; i < n; i++) {
    while (cum[i] - cum[lo] > HEADING_WINDOW_PX) lo++;
    if (hi < i) hi = i;
    while (hi < n - 1 && cum[hi] - cum[i] < HEADING_WINDOW_PX) hi++;
    const dx = pts[hi][0] - pts[lo][0];
    const dy = pts[hi][1] - pts[lo][1];
    const l = Math.hypot(dx, dy);
    out.push(l >= HEADING_WINDOW_PX ? [dx / l, dy / l] : null);
  }
  return out;
}

/** Viterbi over [off-road, ...road candidates] per point; returns the chosen state per point (0 = off-road). */
function bestStates(pts: Pt[], cands: Candidate[][], net: Net): number[] {
  const n = pts.length;
  const head = headings(pts);
  const offScore = -(OFF_ROAD_PX * OFF_ROAD_PX) / (2 * SIGMA_PX * SIGMA_PX);
  const emit = (i: number): Float64Array => {
    const e = new Float64Array(cands[i].length + 1);
    e[0] = offScore;
    cands[i].forEach((c, k) => {
      let v = -(c.d * c.d) / (2 * SIGMA_PX * SIGMA_PX);
      const h = head[i];
      if (h) v -= HEADING_WEIGHT * (1 - Math.abs(h[0] * c.tx + h[1] * c.ty));
      e[k + 1] = v;
    });
    return e;
  };
  const back: Int32Array[] = [new Int32Array(cands[0].length + 1)];
  let score = emit(0);
  for (let i = 1; i < n; i++) {
    const e = emit(i);
    const next = new Float64Array(e.length);
    const bp = new Int32Array(e.length);
    const straight = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    for (let j = 0; j < e.length; j++) {
      let best = -Infinity;
      let arg = 0;
      for (let k = 0; k < score.length; k++) {
        let step: number;
        if (j === 0 && k === 0) step = 0;
        else if (j === 0 || k === 0) step = -SWITCH_COST;
        else step = -Math.abs(roadDistance(cands[i - 1][k - 1], cands[i][j - 1], net) - straight) / DETOUR_PX;
        const v = score[k] + step;
        if (v > best) {
          best = v;
          arg = k;
        }
      }
      next[j] = best + e[j];
      bp[j] = arg;
    }
    score = next;
    back.push(bp);
  }
  const states = new Array<number>(n);
  let s = 0;
  for (let k = 1; k < score.length; k++) if (score[k] > score[s]) s = k;
  for (let i = n - 1; i >= 0; i--) {
    states[i] = s;
    s = back[i][s];
  }
  return states;
}

/** Gaussian smoothing of a stretch (ends kept), in samples. */
function smooth(pts: Pt[]): Pt[] {
  if (pts.length < 3) return pts.map((p): Pt => [p[0], p[1]]);
  return pts.map((p, i): Pt => {
    if (i === 0 || i === pts.length - 1) return [p[0], p[1]];
    let sx = 0;
    let sy = 0;
    let sw = 0;
    for (let j = Math.max(0, i - SMOOTH_HALF); j <= Math.min(pts.length - 1, i + SMOOTH_HALF); j++) {
      const w = Math.exp(-((j - i) ** 2) / (2 * SMOOTH_SIGMA * SMOOTH_SIGMA));
      sx += w * pts[j][0];
      sy += w * pts[j][1];
      sw += w;
    }
    return [sx / sw, sy / sw];
  });
}

/**
 * Cuts out-and-back spurs: the line comes back near an earlier point soon after going away. A cut
 * jumps to the return point and carries on from there; a cut can leave a new spur behind an earlier
 * point, so passes repeat until one cuts nothing.
 */
function trimSpurs(line: Pt[]): Pt[] {
  let pl = line;
  for (let changed = true; changed; ) {
    changed = false;
    const out: Pt[] = [];
    let i = 0;
    while (i < pl.length) {
      out.push(pl[i]);
      let travel = 0;
      let far = 0;
      let cut = -1;
      for (let j = i + 1; j < pl.length; j++) {
        travel += Math.hypot(pl[j][0] - pl[j - 1][0], pl[j][1] - pl[j - 1][1]);
        if (travel > SPUR_TRAVEL_PX) break;
        const d = Math.hypot(pl[j][0] - pl[i][0], pl[j][1] - pl[i][1]);
        far = Math.max(far, d);
        if (far > SPUR_AWAY_PX && d < SPUR_RETURN_PX) cut = j;
      }
      if (cut > i + 1) {
        changed = true;
        i = cut;
      } else i++;
    }
    pl = out;
  }
  return pl;
}

/** Drops points closer than MIN_SPACING_PX to the previous kept one (the last point stays). */
function thin(line: Pt[]): Pt[] {
  if (line.length < 3) return line;
  const out: Pt[] = [line[0]];
  for (let i = 1; i < line.length - 1; i++) {
    const q = out[out.length - 1];
    if (Math.hypot(line[i][0] - q[0], line[i][1] - q[1]) >= MIN_SPACING_PX) out.push(line[i]);
  }
  const last = line[line.length - 1];
  const q = out[out.length - 1];
  if (out.length > 1 && Math.hypot(last[0] - q[0], last[1] - q[1]) < MIN_SPACING_PX) out.pop();
  out.push(last);
  return out;
}

/** Rounds corners, keeping the ends. */
function chaikin(line: Pt[]): Pt[] {
  let pl = line;
  for (let pass = 0; pass < CHAIKIN_PASSES && pl.length >= 3; pass++) {
    const q: Pt[] = [pl[0]];
    for (let k = 0; k + 1 < pl.length; k++) {
      const [a, b] = [pl[k], pl[k + 1]];
      q.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]], [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
    }
    q.push(pl[pl.length - 1]);
    pl = q;
  }
  return pl;
}

/**
 * Matches one piece of a run, given in map px with each point's time (seconds from the run's start).
 * `line` is the drawn polyline (before simplification for storage). `pointPx[i]` is where input
 * point i sits in the drawing; a point inside a fight's time window sits where the fight began,
 * because the line holds still while a fight lasts.
 */
export function matchPx(
  times: number[],
  pts: Pt[],
  fights: { startSec: number; endSec: number }[],
  netIn: RoadNetwork = ROAD_NETWORK,
): { line: Pt[]; pointPx: Pt[] } {
  if (pts.length === 0) return { line: [], pointPx: [] };
  const net = prepare(netIn);

  // 1. Fight stillness: drop points strictly inside any fight (never the first), remembering where each input point went.
  const keptIdx: number[] = [];
  const slot = new Array<number>(pts.length);
  pts.forEach((_, i) => {
    const inFight = i > 0 && fights.some((f) => times[i] > f.startSec && times[i] < f.endSec);
    if (!inFight) keptIdx.push(i);
    slot[i] = keptIdx.length - 1;
  });
  const kept = keptIdx.map((i) => pts[i]);
  const n = kept.length;

  // 2-4. Candidates, scores, Viterbi.
  const cands = kept.map((p) => candidates(p, net));
  const states = bestStates(kept, cands, net);

  // 5. Geometry: road stretches along the road; off-road stretches smoothed and eased onto the roads either side.
  const pos: Pt[] = new Array(n);
  const line: Pt[] = [];
  for (let i = 0; i < n; ) {
    let j = i;
    const onRoad = states[i] !== 0;
    while (j < n && (states[j] !== 0) === onRoad) j++;
    if (onRoad) {
      let prev = cands[i][states[i] - 1];
      pos[i] = prev.pt;
      line.push(prev.pt);
      for (let k = i + 1; k < j; k++) {
        const c = cands[k][states[k] - 1];
        line.push(...roadBetween(prev, c, net).slice(1));
        pos[k] = c.pt;
        prev = c;
      }
    } else {
      const seg = smooth(kept.slice(i, j));
      const from = i > 0 ? pos[i - 1] : null;
      const to = j < n ? cands[j][states[j] - 1].pt : null;
      const m = seg.length;
      // Each end eases onto its road by blending toward the road point, never by shifting: a shift by
      // the end's offset throws the neighbours of an outlying end across the road (a dip below drawn
      // above). Blended, a point lies between where the runner was and the road. A stretch too short
      // for both easings splits it, so the two blends never add up past the road.
      const ease = from && to ? Math.min(SHIFT_POINTS, (m - 1) / 2) : SHIFT_POINTS;
      seg.forEach((p, q) => {
        const ws = from && ease > 0 ? Math.max(0, 1 - q / ease) : 0;
        const we = to && ease > 0 ? Math.max(0, 1 - (m - 1 - q) / ease) : 0;
        const moved: Pt = [
          p[0] + (from ? ws * (from[0] - p[0]) : 0) + (to ? we * (to[0] - p[0]) : 0),
          p[1] + (from ? ws * (from[1] - p[1]) : 0) + (to ? we * (to[1] - p[1]) : 0),
        ];
        pos[i + q] = moved;
        line.push(moved);
      });
    }
    i = j;
  }

  // 6. Clean-up: out-and-back spurs, rounded corners, then spurs again: rounding pulls a near-miss
  // (a return just over SPUR_RETURN_PX away) close enough to count.
  const drawn = trimSpurs(chaikin(thin(trimSpurs(thin(line)))));
  return { line: drawn, pointPx: slot.map((k) => pos[k]) };
}

/** matchPx for a piece of an upload's track (game units, times in seconds from the run's start). */
export function matchPiece(
  piece: TrackPoint[],
  fights: { startSec: number; endSec: number }[],
  net: RoadNetwork = ROAD_NETWORK,
): { line: Pt[]; pointPx: Pt[] } {
  return matchPx(
    piece.map((p) => p[0]),
    piece.map((p) => gameToMap(p[1], p[2])),
    fights,
    net,
  );
}
