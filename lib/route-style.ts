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
