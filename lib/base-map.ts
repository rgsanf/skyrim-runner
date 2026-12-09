import { IMAGE_BOUNDS, MAP_TILES, MAP_VIEW_SIZE, pixelToLatLng } from "./coords";
import { gameToMap, mapToGame } from "./game-map";
import type { MapStyle } from "./map-style";
import { MAP_HEIGHT } from "./places";
import satelliteView from "./satellite-view.json";

type Pt = [number, number];

/**
 * Where the realistic map's tiles are served: the Cloudflare Pages site the README's hosting steps
 * create ("Realistic map"). If the Pages project gets another name, this line changes with it.
 */
export const REALISTIC_TILES_URL = "https://skyrim-satellite.pages.dev";

/**
 * A map the app can draw on, one per map style. Each has its own Leaflet frame (latLng = [lat, lng]);
 * everything drawn on it comes either in map units (the paper map's pixels, the frame places and
 * roads are measured in) or in game units, and the base map places both.
 */
export interface BaseMap {
  id: MapStyle;
  /** The units its art is laid out in: a path given in both is drawn from this one. */
  units: "map" | "game";
  /** CRS.Simple's transformation, latLng [lat, lng] -> zoom-0 pixel: (a·lng + b, c·lat + d). */
  transformation: [number, number, number, number];
  /** Leaflet bounds of the art: the map shows, and fits, exactly this. */
  bounds: [Pt, Pt];
  /** The art's width and height on screen at zoom 0, in pixels. */
  size: Pt;
  tiles: { url: string; tileSize: number; minNativeZoom: number; maxNativeZoom: number; attribution?: string };
  /** Highest zoom, given the zoom that fits the whole art in the container. */
  maxZoom(fitZoom: number): number;
  /** Map units -> latLng. */
  fromPx(x: number, y: number): Pt;
  /** Game units -> latLng. */
  fromGame(x: number, y: number): Pt;
  /** latLng -> game units. */
  toGame(lat: number, lng: number): Pt;
  /** Game units one screen pixel spans at zoom 0, near this game position. */
  gameUnitsPerPixel(x: number, y: number): number;
}

/** The in-game paper map, in map units (CRS.Simple as it comes). */
export const CANVAS: BaseMap = {
  id: "canvas",
  units: "map",
  transformation: [1, 0, -1, 0], // CRS.Simple's own
  bounds: IMAGE_BOUNDS,
  size: MAP_VIEW_SIZE,
  tiles: MAP_TILES,
  maxZoom: (fit) => fit + 2,
  fromPx: pixelToLatLng,
  fromGame: (x, y) => pixelToLatLng(...gameToMap(x, y)),
  toGame: (lat, lng) => mapToGame(lng, MAP_HEIGHT - lat),
  gameUnitsPerPixel(x, y) {
    // The paper map isn't to scale, so its scale in game units varies; measure it locally.
    const [px, py] = gameToMap(x, y);
    const [gx, gy] = mapToGame(px, py);
    const [ax, ay] = mapToGame(px + 1, py);
    const [bx, by] = mapToGame(px, py + 1);
    return (Math.hypot(ax - gx, ay - gy) + Math.hypot(bx - gx, by - gy)) / 2;
  },
};

/**
 * The realistic map's frame (scripts/build_satellite.py): satellite pixel
 * (sx, sy) = ((game x - originX) / unitsPerPx, (originY - game y) / unitsPerPx), and latLng is
 * simply [game y, game x], so zoom 0 is one screen pixel per satellite pixel (full resolution).
 */
export const SATELLITE_VIEW = satelliteView;

/** The realistic map, UESP's overhead render in game units, its tiles served at `tilesUrl` ({z}/{x}/{y}.webp below it). */
export function realisticMap(tilesUrl: string): BaseMap {
  const { originX, originY, unitsPerPx, width, height, tileSize, minNativeZoom, maxNativeZoom } = SATELLITE_VIEW;
  return {
    id: "realistic",
    units: "game",
    transformation: [1 / unitsPerPx, -originX / unitsPerPx, -1 / unitsPerPx, originY / unitsPerPx],
    bounds: [
      [originY - height * unitsPerPx, originX],
      [originY, originX + width * unitsPerPx],
    ],
    size: [width, height],
    tiles: {
      url: `${tilesUrl.replace(/\/+$/, "")}/{z}/{x}/{y}.webp`,
      tileSize,
      minNativeZoom,
      maxNativeZoom,
      attribution:
        'Map: <a href="https://en.uesp.net/wiki/Skyrim:Maps" target="_blank" rel="noopener">UESP</a>, ' +
        '<a href="https://creativecommons.org/licenses/by-sa/2.5/" target="_blank" rel="noopener">CC BY-SA 2.5</a>',
    },
    maxZoom: (fit) => Math.max(fit, maxNativeZoom + 1), // one step past full resolution
    fromPx: (x, y) => {
      const [gx, gy] = mapToGame(x, y);
      return [gy, gx];
    },
    fromGame: (x, y) => [y, x],
    toGame: (lat, lng) => [lng, lat],
    gameUnitsPerPixel: () => unitsPerPx,
  };
}

/** Each map style's base map. */
export const BASE_MAPS: Record<MapStyle, BaseMap> = { canvas: CANVAS, realistic: realisticMap(REALISTIC_TILES_URL) };

/** A view to carry from one base map to another: its center and scale, in game units. */
export interface GameView {
  center: Pt;
  /** Game units per screen pixel. */
  unitsPerPixel: number;
}

/** The latLng center and (unclamped) zoom that show `view` on `base`. */
export function viewOn(base: BaseMap, view: GameView): { center: Pt; zoom: number } {
  const [x, y] = view.center;
  return { center: base.fromGame(x, y), zoom: Math.log2(base.gameUnitsPerPixel(x, y) / view.unitsPerPixel) };
}

/** The game view of a latLng center and zoom on `base`. */
export function gameViewOf(base: BaseMap, center: Pt, zoom: number): GameView {
  const [x, y] = base.toGame(center[0], center[1]);
  return { center: [x, y], unitsPerPixel: base.gameUnitsPerPixel(x, y) / 2 ** zoom };
}

/**
 * A path in latLngs on `base`: its game-unit version when it has one and the base map is laid out
 * in game units (the realistic map), else its map-unit version.
 */
export function projectLines(base: BaseMap, px: Pt[][], game?: Pt[][]): Pt[][] {
  if (base.units === "game" && game) return game.map((line) => line.map(([x, y]) => base.fromGame(x, y)));
  return px.map((line) => line.map(([x, y]) => base.fromPx(x, y)));
}

/** One point in latLngs on `base`, chosen as projectLines chooses. */
export function projectPoint(base: BaseMap, px: Pt, game?: Pt | null): Pt {
  if (base.units === "game" && game) return base.fromGame(game[0], game[1]);
  return base.fromPx(px[0], px[1]);
}
