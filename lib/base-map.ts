import type { MapLight } from "./map-light";
import satelliteView from "./satellite-view.json";

type Pt = [number, number];

/**
 * The map: UESP's overhead render of Skyrim, laid out in game units (scripts/build_satellite.py
 * writes its frame). Satellite pixel (sx, sy) = ((game x - originX) / unitsPerPx, (originY - game y) / unitsPerPx),
 * and latLng is simply [game y, game x], so zoom 0 is one screen pixel per satellite pixel (full resolution).
 */
export const SATELLITE_VIEW = satelliteView;

const { originX, originY, unitsPerPx, width, height, tileSize, minNativeZoom, maxNativeZoom } = SATELLITE_VIEW;

/**
 * Where the map's tiles are served, in each light: the Cloudflare Pages sites the README's hosting
 * steps create ("The map"), one per light because a site holds at most 20,000 files and each
 * light's tiles are about 12,500. If a Pages project gets another name, its line changes with it.
 */
export const TILES_URLS: Record<MapLight, string> = {
  day: "https://skyrim-satellite.pages.dev",
  night: "https://skyrim-satellite-night.pages.dev",
};

/** CRS.Simple's transformation, latLng [lat, lng] -> zoom-0 pixel: (a·lng + b, c·lat + d). */
export const MAP_TRANSFORMATION: [number, number, number, number] = [
  1 / unitsPerPx,
  -originX / unitsPerPx,
  -1 / unitsPerPx,
  originY / unitsPerPx,
];

/** Leaflet bounds of the art: the map shows, and fits, exactly this. */
export const MAP_BOUNDS: [Pt, Pt] = [
  [originY - height * unitsPerPx, originX],
  [originY, originX + width * unitsPerPx],
];

/** The art's width and height on screen at zoom 0, in pixels. */
export const MAP_SIZE: Pt = [width, height];

/** Highest zoom, given the zoom that fits the whole art in the container: one step past full resolution. */
export const maxZoomFor = (fitZoom: number): number => Math.max(fitZoom, maxNativeZoom + 1);

export interface MapTiles {
  url: string;
  tileSize: number;
  minNativeZoom: number;
  maxNativeZoom: number;
  attribution: string;
}

/**
 * The tiles to draw the map with in `light`. Both lights share one frame (lib/satellite-view.json),
 * so a change of light swaps only the tiles, never the map.
 */
export function tilesFor(light: MapLight): MapTiles {
  return {
    url: `${TILES_URLS[light].replace(/\/+$/, "")}/{z}/{x}/{y}.webp`,
    tileSize,
    minNativeZoom,
    maxNativeZoom,
    attribution: 'Map: <a href="https://en.uesp.net/wiki/Skyrim:Maps" target="_blank" rel="noopener">UESP</a>',
  };
}

/** Game units -> latLng. */
export const fromGame = (x: number, y: number): Pt => [y, x];

/** latLng -> game units. */
export const toGame = (lat: number, lng: number): Pt => [lng, lat];

/** Pieces of a path in game units -> latLngs. */
export const linesFromGame = (lines: Pt[][]): Pt[][] => lines.map((line) => line.map(([x, y]) => fromGame(x, y)));
