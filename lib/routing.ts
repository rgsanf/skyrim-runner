import type { RoadNetwork } from "./types";

type Pt = [number, number];

export interface Route {
  points: Pt[];
  /** The same path in game units, edge for edge, when routed with the game network too. */
  gamePoints?: Pt[];
  lengthPx: number;
  /** Places on the path in order (junctions omitted), consecutive duplicates removed. */
  placeIds: string[];
}

interface Step {
  to: string;
  edge: number;
  reversed: boolean;
  length: number;
}

const isPlace = (id: string) => !id.startsWith("j-");

/**
 * Where a junction has two forks close together (or a place sits up a road its neighbours share), two of
 * its edges leave it along the same road. Two roads out of a node are one road while they run within this
 * share of the network's width of each other (about two pixels on the paper map, whose traces of one road
 * wander a pixel or so apart; 470 game units)...
 */
const SAME_ROAD = 1 / 750;
/** ...and a route through the node leaves out the stretch they share, when longer than this many times that. */
const SHARED_MIN = 4;

function polylineLength(points: Pt[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  }
  return total;
}

const adjacencyCache = new WeakMap<RoadNetwork, Map<string, Step[]>>();

function adjacency(net: RoadNetwork): Map<string, Step[]> {
  let adj = adjacencyCache.get(net);
  if (adj) return adj;
  adj = new Map(net.nodes.map((n) => [n.id, [] as Step[]]));
  net.edges.forEach((e, i) => {
    const length = polylineLength(e.points);
    adj!.get(e.a)?.push({ to: e.b, edge: i, reversed: false, length });
    adj!.get(e.b)?.push({ to: e.a, edge: i, reversed: true, length });
  });
  adjacencyCache.set(net, adj);
  return adj;
}

function pushDistinct(list: string[], id: string) {
  if (list.at(-1) !== id) list.push(id);
}

/**
 * The shortest road from one node to another, by `net`'s lengths. With `game`, the same network in
 * game units (ROAD_NETWORK_GAME: the same nodes and edges in the same order), the route carries the
 * same edges' game-unit path too, so both maps draw one route.
 */
export function shortestPath(net: RoadNetwork, from: string, to: string, game?: RoadNetwork): Route | null {
  const adj = adjacency(net);
  if (!adj.has(from) || !adj.has(to)) return null;

  // Dijkstra; the network has a few dozen nodes, so a linear scan for the minimum is plenty.
  const dist = new Map<string, number>([[from, 0]]);
  const prev = new Map<string, { node: string; step: Step }>();
  const done = new Set<string>();
  while (true) {
    let current: string | null = null;
    let best = Infinity;
    for (const [id, d] of dist) {
      if (!done.has(id) && d < best) {
        best = d;
        current = id;
      }
    }
    if (current === null) return null;
    if (current === to) break;
    done.add(current);
    for (const step of adj.get(current)!) {
      const d = best + step.length;
      if (d < (dist.get(step.to) ?? Infinity)) {
        dist.set(step.to, d);
        prev.set(step.to, { node: current, step });
      }
    }
  }

  const steps: Step[] = [];
  for (let id = to; id !== from; id = prev.get(id)!.node) steps.unshift(prev.get(id)!.step);

  const placeIds: string[] = [];
  if (isPlace(from)) placeIds.push(from);
  for (const step of steps) if (isPlace(step.to)) pushDistinct(placeIds, step.to);
  const route: Route = { points: pathAlong(net, from, steps), lengthPx: dist.get(to)!, placeIds };
  if (game) route.gamePoints = pathAlong(game, from, steps);
  return route;
}

/**
 * The polyline along `steps` from `from` on `net` (one point when there are no steps). Where two steps
 * meet on a stretch of road both run along, it turns where they part instead of going out and back.
 */
function pathAlong(net: RoadNetwork, from: string, steps: Step[]): Pt[] {
  if (steps.length === 0) {
    const n = net.nodes.find((x) => x.id === from)!;
    return [[n.x, n.y]];
  }
  const tol = sameRoad(net);
  let points: Pt[] = [];
  let last: Pt[] = [];
  for (const step of steps) {
    const pts = net.edges[step.edge].points;
    const ordered = step.reversed ? [...pts].reverse() : pts;
    if (!points.length) {
      points = [...ordered];
    } else {
      const back = [...points].reverse();
      const out = together(back, ordered, tol);
      const on = together(ordered, [...last].reverse(), tol);
      if (Math.min(out, on) > SHARED_MIN * tol) {
        points = after(back, out).reverse().concat(after(ordered, on));
      } else {
        points.push(...ordered.slice(1));
      }
    }
    last = ordered;
  }
  return points;
}

const sameRoadCache = new WeakMap<RoadNetwork, number>();

function sameRoad(net: RoadNetwork): number {
  let tol = sameRoadCache.get(net);
  if (tol === undefined) {
    const xs = net.nodes.map((n) => n.x);
    tol = (Math.max(...xs) - Math.min(...xs)) * SAME_ROAD;
    sameRoadCache.set(net, tol);
  }
  return tol;
}

function distanceToLine(p: Pt, line: Pt[]): number {
  let best = line.length ? Math.hypot(p[0] - line[0][0], p[1] - line[0][1]) : Infinity;
  for (let i = 1; i < line.length; i++) {
    const [x0, y0] = line[i - 1];
    const dx = line[i][0] - x0;
    const dy = line[i][1] - y0;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p[0] - x0) * dx + (p[1] - y0) * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(p[0] - x0 - t * dx, p[1] - y0 - t * dy));
  }
  return best;
}

/** The point `s` along `line` from its start, and the index of the segment it lies on. */
function pointAlong(line: Pt[], s: number): { p: Pt; i: number } {
  let start = 0;
  for (let i = 1; i < line.length; i++) {
    const len = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
    if (len > 0 && start + len >= s) {
      const t = (s - start) / len;
      return { p: [line[i - 1][0] + t * (line[i][0] - line[i - 1][0]), line[i - 1][1] + t * (line[i][1] - line[i - 1][1])], i };
    }
    start += len;
  }
  return { p: line[line.length - 1], i: line.length };
}

/** How far `a` runs within `tol` of `b`, from `a`'s start (where `b` starts too), checked every tol / 2. */
function together(a: Pt[], b: Pt[], tol: number): number {
  const length = polylineLength(a);
  let s = 0;
  while (s + tol / 2 <= length && distanceToLine(pointAlong(a, s + tol / 2).p, b) <= tol) s += tol / 2;
  return s;
}

/** `line` from `s` along it on. */
function after(line: Pt[], s: number): Pt[] {
  const { p, i } = pointAlong(line, s);
  const rest = line.slice(i);
  return rest.length && rest[0][0] === p[0] && rest[0][1] === p[1] ? rest : [p, ...rest];
}

/** The route through every stop in order, leg by leg (see shortestPath for `game`). */
export function routeForStops(net: RoadNetwork, stops: string[], game?: RoadNetwork): Route | null {
  if (stops.length < 2) return null;
  const route: Route = { points: [], lengthPx: 0, placeIds: [], ...(game && { gamePoints: [] }) };
  for (let i = 1; i < stops.length; i++) {
    const leg = shortestPath(net, stops[i - 1], stops[i], game);
    if (!leg) return null;
    route.points.push(...(route.points.length ? leg.points.slice(1) : leg.points));
    if (route.gamePoints && leg.gamePoints) {
      route.gamePoints.push(...(route.gamePoints.length ? leg.gamePoints.slice(1) : leg.gamePoints));
    }
    route.lengthPx += leg.lengthPx;
    for (const id of leg.placeIds) pushDistinct(route.placeIds, id);
  }
  return route;
}
