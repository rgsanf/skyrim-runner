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

/** The parchment of a run's halo, and of the edge around its fight stretches. */
export const HALO_COLOR = "#f3e6c4";

/** How much darker a run's fight stretches are than the rest of its line, in OKLCH lightness (0 to 1). */
export const STOPPED_DARKER = 0.12;

/** Px a fight stretch's parchment edge is wider than the line: the halo's 4, and 1 more. */
export const STOPPED_EDGE = 5;

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toLinear = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const fromLinear = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const hex = (c: number[]) => "#" + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");

/** sRGB hex to OKLab (Björn Ottosson's). */
function oklab(color: string): [number, number, number] {
  const [r, g, b] = rgb(color).map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** OKLab to linear sRGB, which may fall outside 0..1 (not displayable). */
function linearRgb([L, a, b]: [number, number, number]): number[] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/**
 * The color of a run's stretches walked with the belt stopped (in fights, mostly): a darker shade
 * of the run's own, its OKLCH lightness STOPPED_DARKER lower, the hue kept, and the chroma kept
 * as far as a displayable color allows. (Each also gets a parchment edge, STOPPED_EDGE, so even a
 * shade of dark leather stands out.)
 */
export function stoppedColor(runColor: string): string {
  const [L, a, b] = oklab(runColor);
  const lab = (k: number): [number, number, number] => [Math.max(0, L - STOPPED_DARKER), (a * k) / 100, (b * k) / 100];
  const shown = (c: number[]) => c.every((v) => v >= -1e-4 && v <= 1 + 1e-4);
  let k = 100; // percent of the chroma kept
  while (k > 0 && !shown(linearRgb(lab(k)))) k--;
  return hex(linearRgb(lab(k)).map(fromLinear));
}
