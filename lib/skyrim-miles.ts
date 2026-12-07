import type { RoadNetwork } from "./types";
import { ROAD_NETWORK } from "./road-network";
import { shortestPath } from "./routing";

/**
 * Road miles between the hold capitals, from "Skyrim Travel Times/Distances – City to City"
 * (loremaster-lavellan.tumblr.com/post/687267530200481792). Main roads only.
 */
export const CAPITAL_ROAD_MILES: [string, string, number][] = [
  ["whiterun", "markarth", 49],
  ["whiterun", "solitude", 60.9],
  ["whiterun", "morthal", 62.67],
  ["whiterun", "dawnstar", 39.1],
  ["whiterun", "winterhold", 48.3],
  ["whiterun", "windhelm", 40.17],
  ["whiterun", "falkreath", 36.63],
  ["whiterun", "riften", 65.02],
  ["solitude", "markarth", 50.18],
  ["solitude", "falkreath", 96.24],
  ["solitude", "morthal", 26.26],
  ["solitude", "dawnstar", 47.59],
  ["solitude", "winterhold", 88.58],
  ["solitude", "windhelm", 84.34],
  ["solitude", "riften", 110.97],
  ["markarth", "morthal", 59.49],
  ["markarth", "dawnstar", 76.09],
  ["markarth", "winterhold", 121.8],
  ["markarth", "windhelm", 87.88],
  ["markarth", "riften", 97.42],
  ["markarth", "falkreath", 41.23],
  ["morthal", "dawnstar", 16.6],
  ["morthal", "winterhold", 62.31],
  ["morthal", "windhelm", 53.72],
  ["morthal", "riften", 131.11],
  ["morthal", "falkreath", 60.2],
  ["dawnstar", "winterhold", 40.99],
  ["dawnstar", "windhelm", 38.29],
  ["dawnstar", "riften", 74.92],
  ["dawnstar", "falkreath", 63.26],
  ["winterhold", "windhelm", 28.5],
  ["winterhold", "riften", 59.84],
  ["winterhold", "falkreath", 76.33],
  ["windhelm", "riften", 27.8],
  ["windhelm", "falkreath", 74.09],
  ["riften", "falkreath", 51.95],
];

/** Least-squares miles-per-pixel through the origin: Σ(m·p) / Σ(p²). */
export function fitMilesPerPixel(net: RoadNetwork, pairs: [string, string, number][]): number {
  let mp = 0;
  let pp = 0;
  for (const [a, b, miles] of pairs) {
    const route = shortestPath(net, a, b);
    if (!route) continue;
    mp += miles * route.lengthPx;
    pp += route.lengthPx * route.lengthPx;
  }
  return pp > 0 ? mp / pp : 0;
}

let cached: number | null = null;

export function milesPerPixel(): number {
  cached ??= fitMilesPerPixel(ROAD_NETWORK, CAPITAL_ROAD_MILES);
  return cached;
}

export function skyrimMiles(lengthPx: number): number {
  return lengthPx * milesPerPixel();
}
