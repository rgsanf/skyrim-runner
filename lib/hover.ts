// Which run's line the map's pointer is on, where lines cross or overlap.

type P = [number, number];

/** The distance from `p` to the nearest point of the lines (each a polyline of points); Infinity with none. */
export function distanceToLines(p: P, lines: P[][]): number {
  let best = Infinity;
  for (const line of lines) {
    if (line.length === 1) best = Math.min(best, Math.hypot(p[0] - line[0][0], p[1] - line[0][1]));
    for (let k = 0; k + 1 < line.length; k++) {
      const [a, b] = [line[k], line[k + 1]];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
      best = Math.min(best, Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy)));
    }
  }
  return best;
}

/**
 * The run hovered after the pointer moves: `over` is the run whose line is under it (the top one
 * where lines overlap), or null off every line. The run already hovered keeps it while the pointer
 * stays on its line (`onLine`), even over another run's line drawn on top, so following a path
 * across or along another doesn't switch to it.
 */
export function nextHover(current: string | null, over: string | null, onLine: (id: string) => boolean): string | null {
  return current !== null && current !== over && onLine(current) ? current : over;
}
