// The map's light: UESP renders the world from above both by day and by night (scripts/build_satellite.py).

export type MapLight = "day" | "night";

export const MAP_LIGHTS: MapLight[] = ["day", "night"];
export const DEFAULT_MAP_LIGHT: MapLight = "day";
/** Where each browser remembers its choice (named when the light belonged to the realistic map, kept so choices carry over). */
export const MAP_LIGHT_STORAGE_KEY = "skyrim-runner.realistic-light";

export const MAP_LIGHT_LABEL: Record<MapLight, string> = { day: "Day", night: "Night" };

/** A stored choice: "day" or "night"; anything else (or nothing) is the default. */
export function parseStoredMapLight(v: string | null): MapLight {
  return v === "day" || v === "night" ? v : DEFAULT_MAP_LIGHT;
}
