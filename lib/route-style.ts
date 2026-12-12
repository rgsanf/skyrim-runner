import type { MapRun } from "@/components/map/types";

// dim: the runs not selected while one is, and every run while the run form is open.
export const OPACITY = { newest: 1, selected: 1, normal: 0.6, dim: 0.45 } as const;

/** Px wide, the invisible strip along a run's line that takes its clicks and hovers. */
export const HIT_WEIGHT = 18;

/**
 * How a run's line is drawn: its colored core's opacity and width, and its parchment halo's
 * opacity. Hovered (it can be clicked to select it), a run is drawn at full strength, 2 px wider.
 */
export function routeStyle(emphasis: MapRun["emphasis"], hovered: boolean): { opacity: number; weight: number; haloOpacity: number } {
  const opacity = hovered ? 1 : OPACITY[emphasis];
  const weight = (emphasis === "selected" ? 6 : 5) + (hovered ? 2 : 0);
  return { opacity, weight, haloOpacity: 0.7 * opacity };
}

/** The colors of a stretch walked with the belt stopped (in fights, mostly), in place of the run's. */
export const STOPPED_COLORS = { red: "#c0281e", dark: "#1c1410" } as const;

/** Closer than this to fight red (straight-line distance in RGB), a run's color takes the dark instead. */
const NEAR_RED = 90;

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/**
 * The color of a run's stretches walked with the belt stopped: fight red, or near black on a run
 * whose own color is close to red (blood red, ember orange, nightshade), where red wouldn't show.
 */
export function stoppedColor(runColor: string): string {
  const [a, b] = [rgb(runColor), rgb(STOPPED_COLORS.red)];
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < NEAR_RED ? STOPPED_COLORS.dark : STOPPED_COLORS.red;
}
