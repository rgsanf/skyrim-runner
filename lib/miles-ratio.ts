import markersJson from "./game-markers.json";
import { gameToMap } from "./game-map";
import { PLACES } from "./places";
import { ROAD_NETWORK } from "./road-network";
import { shortestPath } from "./routing";
import { CAPITAL_ROAD_MILES } from "./skyrim-miles";

const UNITS_PER_MILE = 112_640;
const markers = (markersJson as unknown as { markers: Record<string, [number, number, number]> }).markers;
const anchors = PLACES.filter((p) => markers[p.id]).map((p) => ({ px: [p.x, p.y], game: markers[p.id] }));

export interface MilesRatio {
  pairs: { a: string; b: string; storyMi: number; gameMi: number; ratio: number }[];
  meanRatio: number;
  cv: number;
}

/**
 * Local inverse of gameToMap at a map pixel: start from the nearest place's marker and take
 * Newton steps with a central-difference Jacobian. Returns the game point and its 2x2 Jacobian
 * (d px / d game), so a px displacement d maps to game units via J^-1 d.
 */
function localInverse(px: [number, number]): { J: number[][] } {
  let best = anchors[0];
  let bd = Infinity;
  for (const a of anchors) {
    const d = Math.hypot(a.px[0] - px[0], a.px[1] - px[1]);
    if (d < bd) [best, bd] = [a, d];
  }
  let g: [number, number] = [best.game[0], best.game[1]];
  const h = 50; // game units
  const jac = (p: [number, number]) => {
    const xp = gameToMap(p[0] + h, p[1]), xm = gameToMap(p[0] - h, p[1]);
    const yp = gameToMap(p[0], p[1] + h), ym = gameToMap(p[0], p[1] - h);
    return [
      [(xp[0] - xm[0]) / (2 * h), (yp[0] - ym[0]) / (2 * h)],
      [(xp[1] - xm[1]) / (2 * h), (yp[1] - ym[1]) / (2 * h)],
    ];
  };
  let J = jac(g);
  let resid = Infinity;
  for (let i = 0; i < 12; i++) {
    const f = gameToMap(g[0], g[1]);
    const r = [px[0] - f[0], px[1] - f[1]];
    resid = Math.hypot(r[0], r[1]);
    if (resid < 1e-6) break;
    const det = J[0][0] * J[1][1] - J[0][1] * J[1][0];
    if (!Number.isFinite(det) || Math.abs(det) < 1e-12) break;
    g = [g[0] + (J[1][1] * r[0] - J[0][1] * r[1]) / det, g[1] + (-J[1][0] * r[0] + J[0][0] * r[1]) / det];
    J = jac(g);
  }
  const det = J[0][0] * J[1][1] - J[0][1] * J[1][0];
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12 || !(resid < 1)) {
    throw new Error(`miles-ratio: inverse of gameToMap did not converge at px (${px[0]}, ${px[1]}); residual ${resid}, det ${det}`);
  }
  return { J };
}

/** Length in miles of a map-pixel polyline, measured in game units segment by segment. */
export function pxPolylineGameMiles(points: [number, number][]): number {
  let units = 0;
  for (let i = 1; i < points.length; i++) {
    const dx = points[i][0] - points[i - 1][0];
    const dy = points[i][1] - points[i - 1][1];
    const { J } = localInverse([(points[i][0] + points[i - 1][0]) / 2, (points[i][1] + points[i - 1][1]) / 2]);
    const det = J[0][0] * J[1][1] - J[0][1] * J[1][0];
    const gx = (J[1][1] * dx - J[0][1] * dy) / det;
    const gy = (-J[1][0] * dx + J[0][0] * dy) / det;
    units += Math.hypot(gx, gy);
  }
  return units / UNITS_PER_MILE;
}

/** Compares the fan's story miles to real in-game road distance for the 36 capital pairs. */
export function storyVsGame(): MilesRatio {
  const pairs = CAPITAL_ROAD_MILES.flatMap(([a, b, storyMi]) => {
    const route = shortestPath(ROAD_NETWORK, a, b);
    if (!route) return [];
    const gameMi = pxPolylineGameMiles(route.points);
    return [{ a, b, storyMi, gameMi, ratio: storyMi / gameMi }];
  });
  const mean = pairs.reduce((s, p) => s + p.ratio, 0) / pairs.length;
  const sd = Math.sqrt(pairs.reduce((s, p) => s + (p.ratio - mean) ** 2, 0) / pairs.length);
  return { pairs, meanRatio: mean, cv: sd / mean };
}
