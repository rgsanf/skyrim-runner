// The map's look: the in-game paper map ("canvas", scripts/build_map.py) or the world itself seen
// from above ("realistic", scripts/build_real_map.py). Both tile sets cover the same frame in the
// same map units, so routes, fights and place icons sit in the same places on either.

export type MapStyle = "canvas" | "realistic";

export const MAP_STYLES: MapStyle[] = ["canvas", "realistic"];
export const DEFAULT_MAP_STYLE: MapStyle = "canvas";
/** Where each browser remembers its choice. */
export const MAP_STYLE_STORAGE_KEY = "skyrim-runner.map-style";

export const MAP_STYLE_LABEL: Record<MapStyle, string> = { canvas: "Canvas", realistic: "Realistic" };

export const MAP_STYLE_TILE_URL: Record<MapStyle, string> = {
  canvas: "/map/{z}/{x}/{y}.webp",
  realistic: "/map-real/{z}/{x}/{y}.webp",
};

/** A stored choice: "canvas" or "realistic"; anything else (or nothing) is the default. */
export function parseStoredMapStyle(v: string | null): MapStyle {
  return v === "canvas" || v === "realistic" ? v : DEFAULT_MAP_STYLE;
}
