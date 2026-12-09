import markersJson from "./game-markers.json";
import { PLACES } from "./places";

type Pair = { game: [number, number]; px: [number, number] };

/** Solve A·x = b (square) by Gaussian elimination with partial pivoting. A and b are modified. */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]];
    [b[c], b[piv]] = [b[piv], b[c]];
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / A[c][c];
      if (f === 0) continue;
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k];
    x[r] = s / A[r][r];
  }
  return x;
}

const kernel = (r2: number) => (r2 === 0 ? 0 : 0.5 * r2 * Math.log(r2)); // r² log r

/**
 * Game units -> map pixels: affine least squares plus a thin-plate spline on the
 * residuals, so the result passes exactly through every control point. Nothing in it is specific
 * to either frame, so swapping each pair's `game` and `px` fits the inverse (see mapToGame).
 */
export function fitGameToMap(pairs: Pair[]): (x: number, y: number) => [number, number] {
  const n = pairs.length;
  // Work in normalised input coordinates (centred, unit RMS radius) for conditioning.
  const cx = pairs.reduce((s, p) => s + p.game[0], 0) / n;
  const cy = pairs.reduce((s, p) => s + p.game[1], 0) / n;
  const scale = Math.sqrt(pairs.reduce((s, p) => s + (p.game[0] - cx) ** 2 + (p.game[1] - cy) ** 2, 0) / n) || 1;
  const g = pairs.map((p) => [(p.game[0] - cx) / scale, (p.game[1] - cy) / scale]);

  // Affine part: normal equations (3x3) for each output axis.
  const N = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const rhs = [
    [0, 0, 0],
    [0, 0, 0],
  ];
  pairs.forEach((p, i) => {
    const row = [1, g[i][0], g[i][1]];
    for (let a = 0; a < 3; a++) {
      for (let b = 0; b < 3; b++) N[a][b] += row[a] * row[b];
      rhs[0][a] += row[a] * p.px[0];
      rhs[1][a] += row[a] * p.px[1];
    }
  });
  const affine = [0, 1].map((k) => solve(N.map((r) => r.slice()), rhs[k].slice()));
  const affAt = (k: number, u: number, v: number) => affine[k][0] + affine[k][1] * u + affine[k][2] * v;

  // TPS on residuals: (n+3)x(n+3) system.
  const m = n + 3;
  const weights = [0, 1].map((k) => {
    const A = Array.from({ length: m }, () => new Array<number>(m).fill(0));
    const b = new Array<number>(m).fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) A[i][j] = kernel((g[i][0] - g[j][0]) ** 2 + (g[i][1] - g[j][1]) ** 2);
      A[i][n] = A[n][i] = 1;
      A[i][n + 1] = A[n + 1][i] = g[i][0];
      A[i][n + 2] = A[n + 2][i] = g[i][1];
      b[i] = pairs[i].px[k] - affAt(k, g[i][0], g[i][1]);
    }
    return solve(A, b);
  });

  return (x, y) => {
    const u = (x - cx) / scale;
    const v = (y - cy) / scale;
    const out: [number, number] = [0, 0];
    for (const k of [0, 1]) {
      const w = weights[k];
      let s = affAt(k, u, v) + w[n] + w[n + 1] * u + w[n + 2] * v;
      for (let i = 0; i < n; i++) s += w[i] * kernel((u - g[i][0]) ** 2 + (v - g[i][1]) ** 2);
      out[k] = s;
    }
    return out;
  };
}

const named = (markersJson as { allNamed: { name: string; x: number; y: number }[] }).allNamed;

/**
 * Each place's in-game map-marker position (game x, y), matched by exact name. A place whose
 * name isn't exactly one marker's has no entry.
 */
export const PLACE_MARKERS: Record<string, [number, number]> = Object.fromEntries(
  PLACES.flatMap((p) => {
    const hits = named.filter((m) => m.name === p.name);
    return hits.length === 1 ? [[p.id, [hits[0].x, hits[0].y]]] : [];
  }),
);

const CONTROL: Pair[] = PLACES.filter((p) => PLACE_MARKERS[p.id]).map((p) => ({ game: PLACE_MARKERS[p.id], px: [p.x, p.y] }));

/** Game world position -> map pixel, fitted once from each place's marker and icon center. */
export const gameToMap: (x: number, y: number) => [number, number] = fitGameToMap(CONTROL);

/**
 * Map pixel -> game world position: the same kind of fit from the same control points, the other
 * way. Exact at the places; between them it is only as good as the paper map's proportions, so
 * the realistic map uses it only for what has no game position of its own (tracked runs stored
 * before they kept their game path). scripts/trace_game_roads.py fits the same way to carry the
 * paper's roads into game units, as a guide to where the game's roads run.
 */
export const mapToGame: (x: number, y: number) => [number, number] = fitGameToMap(
  CONTROL.map((c) => ({ game: c.px, px: c.game })),
);
