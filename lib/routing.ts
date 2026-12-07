import type { RoadNetwork } from "./types";

type Pt = [number, number];

export interface Route {
  points: Pt[];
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

export function shortestPath(net: RoadNetwork, from: string, to: string): Route | null {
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

  const points: Pt[] = [];
  const placeIds: string[] = [];
  if (isPlace(from)) placeIds.push(from);
  if (steps.length === 0) {
    const n = net.nodes.find((x) => x.id === from)!;
    points.push([n.x, n.y]);
  }
  for (const step of steps) {
    const pts = net.edges[step.edge].points;
    const ordered = step.reversed ? [...pts].reverse() : pts;
    points.push(...(points.length ? ordered.slice(1) : ordered));
    if (isPlace(step.to)) pushDistinct(placeIds, step.to);
  }
  return { points, lengthPx: dist.get(to)!, placeIds };
}

export function routeForStops(net: RoadNetwork, stops: string[]): Route | null {
  if (stops.length < 2) return null;
  const route: Route = { points: [], lengthPx: 0, placeIds: [] };
  for (let i = 1; i < stops.length; i++) {
    const leg = shortestPath(net, stops[i - 1], stops[i]);
    if (!leg) return null;
    route.points.push(...(route.points.length ? leg.points.slice(1) : leg.points));
    route.lengthPx += leg.lengthPx;
    for (const id of leg.placeIds) pushDistinct(route.placeIds, id);
  }
  return route;
}
