import { MAP_HEIGHT, MAP_WIDTH } from "./places";

/** Image pixel [x, y] (top-left origin) → Leaflet CRS.Simple [lat, lng]. */
export function pixelToLatLng(x: number, y: number): [number, number] {
  return [MAP_HEIGHT - y, x];
}

export const IMAGE_BOUNDS: [[number, number], [number, number]] = [
  [0, 0],
  [MAP_HEIGHT, MAP_WIDTH],
];

/** Leaflet bounds of an icon box [x0, y0, x1, y1]. */
export function boxBounds([x0, y0, x1, y1]: [number, number, number, number]): [[number, number], [number, number]] {
  return [pixelToLatLng(x0, y1), pixelToLatLng(x1, y0)];
}

/** Must match the map's zoomSnap. */
export const ZOOM_SNAP = 0.25;

/**
 * Largest snapped zoom at which the whole image fits a container of this size (zoom z draws the
 * image at 2^z scale), or null before the container is laid out. Computed here rather than with
 * Leaflet's getBoundsZoom, which clamps to the map's current minZoom (0 by default) and so can
 * never return the negative zoom a 2048-px image needs on a normal screen.
 */
export function containZoom(width: number, height: number): number | null {
  if (width <= 0 || height <= 0) return null;
  const z = Math.log2(Math.min(width / MAP_WIDTH, height / MAP_HEIGHT));
  return Math.floor(z / ZOOM_SNAP + 1e-9) * ZOOM_SNAP;
}
