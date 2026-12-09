import { gameToMap } from "./game-map";
import { ROAD_NETWORK, ROAD_NETWORK_GAME } from "./road-network";
import type { TrackPoint } from "./tracked-types";
import type { RoadNetwork } from "./types";

type Pt = [number, number];

/*
 * Draws a run's path on the paper map: on the printed road wherever the runner followed a road, and
 * as their real (smoothed) path where they left it. Road-or-not is decided over whole stretches by a
 * hidden Markov model (Viterbi) over positions on the roads plus an "off-road" state, so the line
 * can't flip between the two from one point to the next. Design:
 * docs/superpowers/specs/2026-12-08-route-lines-foes-and-trims-design.md, section 1.
 *
 * A position on a road is a place along one of the paper map's roads. Two things put the runner
 * there: being near the road where the game has it (ROAD_NETWORK_GAME, the same edges traced along
 * the game's own roads; the place along it is carried over to the paper's drawing of that road), or
 * being near where the paper draws it, through the game-to-map fit. Either is enough. The first is
 * exact wherever the game has a road but the paper draws it up to ~40 px away; the second covers
 * roads the paper draws but the game only has as a worn path, or none. The first is only trusted
 * where no other paper road is drawn nearer the game's road than its own drawing (the paper can
 * draw a road along a different way than the game's, as Riverwood's road to Helgen east of the
 * river, where the game's road from Riverwood to Helgen is the Falkreath road to the Guardian
 * Stones). Near a junction the roads that meet there don't count: the paper's junctions can sit
 * 40 px from the game's. Everything else is map px.
 */
const CANDIDATE_PX = 45; // a paper road counts as a candidate within this distance
const SIGMA_PX = 15; // the game-to-map fit and the art put the runner ~16 px off the printed road
const CANDIDATE_GAME = 3000; // a game road counts as a candidate within this distance (game units; a map px is ~230)
const SIGMA_GAME = 600; // how far a runner on a game road strays from its traced centre line (verges, corners cut)
const OFF_ROAD_SIGMAS = 5 / 3; // off-road scores like a road this many sigmas away
const HEADING_WEIGHT = 3; // penalty for crossing a road rather than following it
const HEADING_WINDOW_PX = 8; // heading over +-this much travel; none while standing
const HEADING_WINDOW_GAME = 800; // the same, along game roads
const DETOUR_PX = 8; // road distance vs straight distance between steps, per unit of score
const DETOUR_GAME = 500; // the same along game roads
const SWITCH_COST = 6; // stepping onto or off a road
const ALIGN_STEP_PX = 2; // the game's and the paper's drawing of a road are lined up at this spacing
const TRUST_MARGIN_PX = 20; // a game road is its paper road unless another is drawn this much nearer it...
const TRUST_JUNCTION = 8000; // ...not counting roads that meet it at a junction this near (game units along it)
const SMOOTH_SIGMA = 1.5; // off-road smoothing, in samples
const SMOOTH_HALF = 4; // samples either side
const SHIFT_POINTS = 5; // an off-road stretch eases from/to the road over this many points
const SPUR_RETURN_PX = 2.5; // an out-and-back comes back this close...
const SPUR_TRAVEL_PX = 45; // ...within this much travel...
const SPUR_AWAY_PX = 4; // ...after going further away than this
const CHAIKIN_PASSES = 3;
const MIN_SPACING_PX = 1; // points closer than this to the previous one are dropped before rounding

/**
 * The roads to draw on (in map px), the same roads as the game has them (in game units: the same
 * nodes and edges, in the same order), and the game-to-map fit.
 */
export interface Roads {
  paper: RoadNetwork;
  game: RoadNetwork;
  toPaper: (x: number, y: number) => Pt;
}

/** The paper map's roads, and the game's. */
export const PAPER_ROADS: Roads = { paper: ROAD_NETWORK, game: ROAD_NETWORK_GAME, toPaper: gameToMap };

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

/**
 * Where a game edge's arc lengths fall along its paper edge: g[k] -> p[k], both rising; trusted[k]:
 * no other paper road is drawn nearer the game's road there (TRUST_MARGIN_PX).
 */
interface Alignment {
  g: number[];
  p: number[];
  trusted: boolean[];
}

interface Prepared {
  paper: Net;
  game: Net;
  align: Alignment[];
  toPaper: (x: number, y: number) => Pt;
}

function shape(points: [number, number][], a = -1, b = -1): Edge {
  const pts = points.map((p): Pt => [p[0], p[1]]);
  const cum = [0];
  for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { pts, cum, len: cum[cum.length - 1], a, b, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
}

function prepareNet(net: RoadNetwork): Net {
  const index = new Map(net.nodes.map((nd, i) => [nd.id, i]));
  const n = net.nodes.length;
  const edges = net.edges.map((e) => shape(e.points, index.get(e.a) ?? -1, index.get(e.b) ?? -1));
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
  return { edges, n, dist, prevNode, prevEdge };
}

/** n + 1 points evenly spaced along a polyline, with each one's place as a fractional point index. */
function resample(e: Edge, n: number): { at: Pt[]; index: number[] } {
  const at: Pt[] = [];
  const index: number[] = [];
  let k = 0;
  for (let i = 0; i <= n; i++) {
    const s = (e.len * i) / n;
    while (k < e.cum.length - 2 && e.cum[k + 1] < s) k++;
    const l = e.cum[k + 1] - e.cum[k];
    const f = l === 0 ? 0 : Math.min(1, (s - e.cum[k]) / l);
    at.push([e.pts[k][0] + f * (e.pts[k + 1][0] - e.pts[k][0]), e.pts[k][1] + f * (e.pts[k + 1][1] - e.pts[k][1])]);
    index.push(k + f);
  }
  return { at, index };
}

/**
 * Lines a game edge up with its paper edge: both are sampled every ALIGN_STEP_PX on the map (the
 * game edge through the fit), and dynamic time warping pairs the samples so that paired points are
 * as close as they can be while both run forward. Each game sample goes to the middle of the paper
 * samples paired with it; the ends meet the ends.
 */
function alignEdge(game: Edge, paper: Edge, toPaper: (x: number, y: number) => Pt): Omit<Alignment, "trusted"> {
  if (game.pts.length < 2 || paper.pts.length < 2 || game.len === 0) return { g: [0, game.len], p: [0, paper.len] };
  const mapped = shape(game.pts.map((p) => toPaper(p[0], p[1])));
  const ng = Math.max(1, Math.ceil(mapped.len / ALIGN_STEP_PX));
  const np = Math.max(1, Math.ceil(paper.len / ALIGN_STEP_PX));
  const A = resample(mapped, ng);
  const B = resample(paper, np).at;
  const w = np + 1;
  const D = new Float64Array((ng + 1) * w);
  for (let i = 0; i <= ng; i++) {
    for (let j = 0; j <= np; j++) {
      let before = 0;
      if (i > 0 || j > 0) {
        before = Infinity;
        if (i > 0 && j > 0) before = D[(i - 1) * w + j - 1];
        if (i > 0) before = Math.min(before, D[(i - 1) * w + j]);
        if (j > 0) before = Math.min(before, D[i * w + j - 1]);
      }
      D[i * w + j] = Math.hypot(A.at[i][0] - B[j][0], A.at[i][1] - B[j][1]) + before;
    }
  }
  const lo = new Array<number>(ng + 1).fill(np);
  const hi = new Array<number>(ng + 1).fill(0);
  for (let i = ng, j = np; ; ) {
    lo[i] = Math.min(lo[i], j);
    hi[i] = Math.max(hi[i], j);
    if (i === 0 && j === 0) break;
    const diag = i > 0 && j > 0 ? D[(i - 1) * w + j - 1] : Infinity;
    const up = i > 0 ? D[(i - 1) * w + j] : Infinity;
    const left = j > 0 ? D[i * w + j - 1] : Infinity;
    if (diag <= up && diag <= left) {
      i--;
      j--;
    } else if (up <= left) i--;
    else j--;
  }
  // The game edge's own arc length at each sample: mapped and game points correspond one to one.
  const g = A.index.map((x) => {
    const k = Math.min(Math.floor(x), game.cum.length - 2);
    return game.cum[k] + (x - k) * (game.cum[k + 1] - game.cum[k]);
  });
  const p = lo.map((l, i) => ((l + hi[i]) / 2) * (paper.len / np));
  g[0] = p[0] = 0;
  g[ng] = game.len;
  p[ng] = paper.len;
  return { g, p };
}

/** Distance from a point to a polyline. */
function distTo(q: Pt, e: Edge): number {
  let best = Infinity;
  for (let k = 0; k + 1 < e.pts.length; k++) {
    const a = e.pts[k];
    const b = e.pts[k + 1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l2));
    best = Math.min(best, Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy));
  }
  return best;
}

/** Marks where a game edge (`k`) can be trusted to be its paper edge: see Alignment. */
function trust(k: number, al: Omit<Alignment, "trusted">, game: Edge, paper: Edge[], toPaper: (x: number, y: number) => Pt): Alignment {
  const trusted = al.g.map((s, i) => {
    const g = pointAt(game, s);
    const m = toPaper(g[0], g[1]);
    const drawn = pointAt(paper[k], al.p[i]);
    const own = Math.hypot(drawn[0] - m[0], drawn[1] - m[1]);
    const reach = own - TRUST_MARGIN_PX;
    const junctions = [s < TRUST_JUNCTION ? game.a : -1, game.len - s < TRUST_JUNCTION ? game.b : -1].filter((n) => n >= 0);
    return paper.every((e, j) => {
      if (j === k || reach <= 0 || junctions.includes(e.a) || junctions.includes(e.b)) return true;
      const [x0, y0, x1, y1] = e.box;
      if (m[0] < x0 - reach || m[0] > x1 + reach || m[1] < y0 - reach || m[1] > y1 + reach) return true;
      return distTo(m, e) >= reach;
    });
  });
  return { ...al, trusted };
}

/** The paper arc length matching game arc length s along an edge, and whether it's trusted there. */
function paperArc(al: Alignment, s: number): { s: number; trusted: boolean } {
  const { g, p } = al;
  if (s <= g[0]) return { s: p[0], trusted: al.trusted[0] };
  if (s >= g[g.length - 1]) return { s: p[p.length - 1], trusted: al.trusted[g.length - 1] };
  let lo = 0;
  let hi = g.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (g[mid] <= s) lo = mid;
    else hi = mid;
  }
  const f = g[hi] === g[lo] ? 0 : (s - g[lo]) / (g[hi] - g[lo]);
  return { s: p[lo] + f * (p[hi] - p[lo]), trusted: al.trusted[f < 0.5 ? lo : hi] };
}

const prepCache = new WeakMap<Roads, Prepared>();

function prepare(roads: Roads): Prepared {
  const cached = prepCache.get(roads);
  if (cached) return cached;
  const ids = (net: RoadNetwork) => [...net.nodes.map((n) => n.id), ...net.edges.map((e) => `${e.a} ${e.b}`)].join(",");
  if (ids(roads.game) !== ids(roads.paper)) throw new Error("the paper and game road networks must have the same nodes and edges in the same order");
  const paper = prepareNet(roads.paper);
  const game = prepareNet(roads.game);
  const align = game.edges.map((e, k) => trust(k, alignEdge(e, paper.edges[k], roads.toPaper), e, paper.edges, roads.toPaper));
  const out = { paper, game, align, toPaper: roads.toPaper };
  prepCache.set(roads, out);
  return out;
}

interface Candidate {
  edge: number;
  s: number; // arc length along the paper edge
  pt: Pt; // the paper position
  score: number; // log-likelihood of the runner being here
  g?: number; // arc length along the game edge, when the game's road put the runner here
}

interface Near {
  s: number; // arc length along the edge
  d: number; // distance from the point
  tx: number; // unit direction of the road there
  ty: number;
}

/**
 * Where an edge passes nearest a point, within `reach`: every stretch of it that does (a road that
 * winds back, like a switchback, can pass a point twice), once each.
 */
function nearOnEdge(p: Pt, e: Edge, reach: number): Near[] {
  const [x0, y0, x1, y1] = e.box;
  if (p[0] < x0 - reach || p[0] > x1 + reach || p[1] < y0 - reach || p[1] > y1 + reach) return [];
  const seg: Near[] = [];
  for (let k = 0; k + 1 < e.pts.length; k++) {
    const a = e.pts[k];
    const b = e.pts[k + 1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    if (l2 === 0) continue;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
    const l = Math.sqrt(l2);
    seg.push({ s: e.cum[k] + t * l, d: Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy), tx: dx / l, ty: dy / l });
  }
  // Local minima of the distance along the edge; neighbouring segments that both end at the
  // nearest vertex give it twice.
  const out: Near[] = [];
  seg.forEach((c, k) => {
    if (c.d > reach || (k > 0 && seg[k - 1].d < c.d) || (k + 1 < seg.length && seg[k + 1].d < c.d)) return;
    if (out.length && Math.abs(out[out.length - 1].s - c.s) < 1e-6 * (1 + e.len)) return;
    out.push(c);
  });
  return out;
}

/** Log-likelihood of being on a road at distance d heading (tx, ty), given the runner's heading h. */
function roadScore(d: number, sigma: number, tx: number, ty: number, h: [number, number] | null): number {
  let v = -(d * d) / (2 * sigma * sigma);
  if (h) v -= HEADING_WEIGHT * (1 - Math.abs(h[0] * tx + h[1] * ty));
  return v;
}

/** Positions on the paper's roads for a point: near the game's road (g, in game units) or near the paper's (p, fitted). */
function candidates(g: Pt, p: Pt, hg: [number, number] | null, hp: [number, number] | null, prep: Prepared): Candidate[] {
  const out: Candidate[] = [];
  prep.paper.edges.forEach((pe, ei) => {
    const mine: Candidate[] = [];
    for (const c of nearOnEdge(g, prep.game.edges[ei], CANDIDATE_GAME)) {
      const at = paperArc(prep.align[ei], c.s);
      if (at.trusted) mine.push({ edge: ei, s: at.s, pt: pointAt(pe, at.s), score: roadScore(c.d, SIGMA_GAME, c.tx, c.ty, hg), g: c.s });
    }
    for (const c of nearOnEdge(p, pe, CANDIDATE_PX)) {
      mine.push({ edge: ei, s: c.s, pt: pointAt(pe, c.s), score: roadScore(c.d, SIGMA_PX, c.tx, c.ty, hp) });
    }
    // The two can agree on a place: keep it once, as likely as the likelier says.
    mine.sort((x, y) => x.s - y.s);
    for (const c of mine) {
      const last = out[out.length - 1];
      if (last && last.edge === ei && c.s - last.s < 1) {
        last.score = Math.max(last.score, c.score);
        last.g ??= c.g;
      } else out.push(c);
    }
  });
  return out;
}

/** The road distance between two positions on a network: arc length s1 along edge i1 and s2 along i2. */
function roadDistance(i1: number, s1: number, i2: number, s2: number, net: Net): number {
  if (i1 === i2) return Math.abs(s2 - s1);
  const e1 = net.edges[i1];
  const e2 = net.edges[i2];
  let best = Infinity;
  for (const [n1, d1] of [[e1.a, s1], [e1.b, e1.len - s1]]) {
    for (const [n2, d2] of [[e2.a, s2], [e2.b, e2.len - s2]]) {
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

/** Unit heading over +-window of travel at each point, or null while standing. */
function headings(pts: Pt[], window: number): ([number, number] | null)[] {
  const n = pts.length;
  const cum = [0];
  for (let k = 1; k < n; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
  const out: ([number, number] | null)[] = [];
  let lo = 0;
  let hi = 0;
  for (let i = 0; i < n; i++) {
    while (cum[i] - cum[lo] > window) lo++;
    if (hi < i) hi = i;
    while (hi < n - 1 && cum[hi] - cum[i] < window) hi++;
    const dx = pts[hi][0] - pts[lo][0];
    const dy = pts[hi][1] - pts[lo][1];
    const l = Math.hypot(dx, dy);
    out.push(l >= window ? [dx / l, dy / l] : null);
  }
  return out;
}

/**
 * How unlikely a step from c1 to c2 is: how far its road distance is from the straight distance the
 * runner covered, along the game's roads when the game put the runner on both, else the paper's.
 */
function stepCost(c1: Candidate, c2: Candidate, game: [Pt, Pt], paper: [Pt, Pt], prep: Prepared): number {
  if (c1.g !== undefined && c2.g !== undefined) {
    const straight = Math.hypot(game[1][0] - game[0][0], game[1][1] - game[0][1]);
    return Math.abs(roadDistance(c1.edge, c1.g, c2.edge, c2.g, prep.game) - straight) / DETOUR_GAME;
  }
  const straight = Math.hypot(paper[1][0] - paper[0][0], paper[1][1] - paper[0][1]);
  return Math.abs(roadDistance(c1.edge, c1.s, c2.edge, c2.s, prep.paper) - straight) / DETOUR_PX;
}

/** Viterbi over [off-road, ...road candidates] per point; returns the chosen state per point (0 = off-road). */
function bestStates(game: Pt[], paper: Pt[], cands: Candidate[][], prep: Prepared): number[] {
  const n = game.length;
  const offScore = -(OFF_ROAD_SIGMAS * OFF_ROAD_SIGMAS) / 2;
  const emit = (i: number): Float64Array => {
    const e = new Float64Array(cands[i].length + 1);
    e[0] = offScore;
    cands[i].forEach((c, k) => (e[k + 1] = c.score));
    return e;
  };
  const back: Int32Array[] = [new Int32Array(cands[0].length + 1)];
  let score = emit(0);
  for (let i = 1; i < n; i++) {
    const e = emit(i);
    const next = new Float64Array(e.length);
    const bp = new Int32Array(e.length);
    const g: [Pt, Pt] = [game[i - 1], game[i]];
    const p: [Pt, Pt] = [paper[i - 1], paper[i]];
    for (let j = 0; j < e.length; j++) {
      let best = -Infinity;
      let arg = 0;
      for (let k = 0; k < score.length; k++) {
        let step: number;
        if (j === 0 && k === 0) step = 0;
        else if (j === 0 || k === 0) step = -SWITCH_COST;
        else step = -stepCost(cands[i - 1][k - 1], cands[i][j - 1], g, p, prep);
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
 * Matches one piece of a run, given in game units with each point's time (seconds from the run's
 * start), and draws it on the paper map. `line` is the drawn polyline in map px (before
 * simplification for storage). `pointPx[i]` is where input point i sits in the drawing; a point
 * inside a fight's time window sits where the fight began, because the line holds still while a
 * fight lasts.
 */
export function matchTrack(
  times: number[],
  pts: Pt[],
  fights: { startSec: number; endSec: number }[],
  roads: Roads = PAPER_ROADS,
): { line: Pt[]; pointPx: Pt[] } {
  if (pts.length === 0) return { line: [], pointPx: [] };
  const prep = prepare(roads);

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
  const fitted = kept.map((p) => prep.toPaper(p[0], p[1]));
  const hg = headings(kept, HEADING_WINDOW_GAME);
  const hp = headings(fitted, HEADING_WINDOW_PX);
  const cands = kept.map((g, i) => candidates(g, fitted[i], hg[i], hp[i], prep));
  const states = bestStates(kept, fitted, cands, prep);

  // 5. Geometry: road stretches along the paper's roads; off-road stretches where the fit puts
  // them, smoothed and eased onto the roads either side.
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
        line.push(...roadBetween(prev, c, prep.paper).slice(1));
        pos[k] = c.pt;
        prev = c;
      }
    } else {
      const seg = smooth(fitted.slice(i, j));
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

/** matchTrack for a piece of an upload's track (game units, times in seconds from the run's start). */
export function matchPiece(
  piece: TrackPoint[],
  fights: { startSec: number; endSec: number }[],
  roads: Roads = PAPER_ROADS,
): { line: Pt[]; pointPx: Pt[] } {
  return matchTrack(
    piece.map((p) => p[0]),
    piece.map((p) => [p[1], p[2]]),
    fights,
    roads,
  );
}
