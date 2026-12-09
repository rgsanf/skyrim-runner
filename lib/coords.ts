import mapView from "./map-view.json";
import { MAP_HEIGHT } from "./places";

/** Map units [x, y] (top-left origin) → Leaflet CRS.Simple [lat, lng]. */
export function pixelToLatLng(x: number, y: number): [number, number] {
  return [MAP_HEIGHT - y, x];
}

/**
 * The part of the map-unit frame the map art covers, [x0, y0, x1, y1] (scripts/build_map.py
 * writes it to lib/map-view.json). The map shows, and fits, exactly this.
 */
export const MAP_VIEW = mapView.view as [number, number, number, number];

export const IMAGE_BOUNDS: [[number, number], [number, number]] = [
  pixelToLatLng(MAP_VIEW[0], MAP_VIEW[3]),
  pixelToLatLng(MAP_VIEW[2], MAP_VIEW[1]),
];

/** Tile settings for the paper map's art in public/map (see scripts/build_map.py). */
export const MAP_TILES = {
  url: "/map/{z}/{x}/{y}.webp",
  tileSize: mapView.tileSize,
  minNativeZoom: mapView.minNativeZoom,
  maxNativeZoom: mapView.maxNativeZoom,
};

/** Leaflet bounds of an icon box [x0, y0, x1, y1]. */
export function boxBounds([x0, y0, x1, y1]: [number, number, number, number]): [[number, number], [number, number]] {
  return [pixelToLatLng(x0, y1), pixelToLatLng(x1, y0)];
}

/** Must match the map's zoomSnap. */
export const ZOOM_SNAP = 0.25;

/** The paper map view's size in map units: its size on screen, in pixels, at zoom 0. */
export const MAP_VIEW_SIZE: [number, number] = [MAP_VIEW[2] - MAP_VIEW[0], MAP_VIEW[3] - MAP_VIEW[1]];

/**
 * Largest snapped zoom at which a view of `size` (its width and height on screen at zoom 0; the
 * paper map's by default) fits a container of this size, zoom z drawing it 2^z times as large, or
 * null before the container is laid out. Computed here rather than with Leaflet's getBoundsZoom,
 * which clamps to the map's current minZoom (0 by default) and so can never return the negative
 * zoom the map needs on a normal screen.
 */
export function containZoom(width: number, height: number, size: [number, number] = MAP_VIEW_SIZE): number | null {
  if (width <= 0 || height <= 0) return null;
  const z = Math.log2(Math.min(width / size[0], height / size[1]));
  return Math.floor(z / ZOOM_SNAP + 1e-9) * ZOOM_SNAP;
}
