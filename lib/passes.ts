import type { TrackPoint } from "./tracked-types";

type Pt = [number, number];

/** A moment a run's track came nearest a spot: when (seconds from its start), where, and how near (game units). */
export interface Pass {
  t: number;
  at: Pt;
  d: number;
}

/**
 * When a run's track passed near a spot, in game units: for each pass within `radius` of it, the
 * moment it came nearest, with where that was and how near, in time order. The track is taken as
 * straight lines between its samples (about a second apart), the time along one in proportion; no
 * line joins one piece to the next. Stretches near the spot less than `mergeSec` apart are one pass,
 * so a path wandering along the radius's edge, or turning back there, isn't split; an out-and-back
 * road gives one pass each way. Where the track stood still, the pass is the moment it arrived.
 */
export function passesNear(track: TrackPoint[][], at: Pt, radius: number, mergeSec = 60): Pass[] {
  const passes: (Pass & { lastT: number })[] = [];
  const near = (t: number, x: number, y: number) => {
    const d = Math.hypot(x - at[0], y - at[1]);
    if (d > radius) return;
    const last = passes[passes.length - 1];
    if (last && t - last.lastT <= mergeSec) {
      if (d < last.d) Object.assign(last, { t, at: [x, y], d });
      last.lastT = t;
    } else {
      passes.push({ t, at: [x, y], d, lastT: t });
    }
  };
  for (const piece of track) {
    if (piece.length === 1) near(piece[0][0], piece[0][1], piece[0][2]);
    for (let k = 0; k + 1 < piece.length; k++) {
      const [ta, xa, ya] = piece[k];
      const [tb, xb, yb] = piece[k + 1];
      const dx = xb - xa;
      const dy = yb - ya;
      const len2 = dx * dx + dy * dy;
      const u = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((at[0] - xa) * dx + (at[1] - ya) * dy) / len2));
      near(ta + u * (tb - ta), xa + u * dx, ya + u * dy);
    }
  }
  return passes.map(({ t, at: p, d }) => ({ t, at: p, d }));
}
