// The map's look: the in-game paper map ("canvas", scripts/build_map.py) or the world itself seen
// from above ("realistic": UESP's overhead render of Skyrim, scripts/build_satellite.py). Each is
// laid out in its own units, map units or game units; lib/base-map.ts places everything on either.

export type MapStyle = "canvas" | "realistic";

export const MAP_STYLES: MapStyle[] = ["canvas", "realistic"];
export const DEFAULT_MAP_STYLE: MapStyle = "realistic";
/** Where each browser remembers its choice. */
export const MAP_STYLE_STORAGE_KEY = "skyrim-runner.map-style";

export const MAP_STYLE_LABEL: Record<MapStyle, string> = { canvas: "Canvas", realistic: "Realistic" };

/** A stored choice: "canvas" or "realistic"; anything else (or nothing) is the default. */
export function parseStoredMapStyle(v: string | null): MapStyle {
  return v === "canvas" || v === "realistic" ? v : DEFAULT_MAP_STYLE;
}

/** The realistic map's light: UESP renders the world both by day and by night. */
export type RealisticLight = "day" | "night";

export const REALISTIC_LIGHTS: RealisticLight[] = ["day", "night"];
export const DEFAULT_REALISTIC_LIGHT: RealisticLight = "day";
/** Where each browser remembers its choice. */
export const REALISTIC_LIGHT_STORAGE_KEY = "skyrim-runner.realistic-light";

export const REALISTIC_LIGHT_LABEL: Record<RealisticLight, string> = { day: "Day", night: "Night" };

/** A stored choice: "day" or "night"; anything else (or nothing) is the default. */
export function parseStoredRealisticLight(v: string | null): RealisticLight {
  return v === "day" || v === "night" ? v : DEFAULT_REALISTIC_LIGHT;
}
