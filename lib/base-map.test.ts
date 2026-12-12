import { describe, expect, it } from "vitest";
import {
  fromGame,
  linesFromGame,
  MAP_BOUNDS,
  MAP_SIZE,
  MAP_TRANSFORMATION,
  maxZoomFor,
  SATELLITE_VIEW,
  TILES_URLS,
  tilesFor,
  toGame,
} from "./base-map";
import { containZoom, coverZoom } from "./coords";
import { PLACE_MARKERS } from "./game-map";
import { PLACES } from "./places";
import { ROAD_NETWORK_GAME } from "./road-network";

const { originX, originY, unitsPerPx, width, height } = SATELLITE_VIEW;

/** Leaflet CRS.Simple with the map's transformation: latLng -> zoom-0 pixel. */
const toPixel = ([lat, lng]: [number, number]): [number, number] => {
  const [a, b, c, d] = MAP_TRANSFORMATION;
  return [a * lng + b, c * lat + d];
};

const inBounds = ([lat, lng]: [number, number]) => {
  const [[south, west], [north, east]] = MAP_BOUNDS;
  return lat > south && lat < north && lng > west && lng < east;
};

describe("the map's frame", () => {
  it("is the UESP render's grid: 500 px per 4096-unit cell, whole cells", () => {
    expect(unitsPerPx).toBe(4096 / 500);
    expect(width % 500).toBe(0);
    expect(height % 500).toBe(0);
    expect(Math.abs(originX % 4096)).toBe(0);
    expect(Math.abs(originY % 4096)).toBe(0);
  });

  it("puts a game position on its satellite pixel at zoom 0", () => {
    for (const [x, y] of [
      [0, 0],
      [21941, -44792],
      [-47782, 128632],
    ]) {
      const [px, py] = toPixel(fromGame(x, y));
      expect(px).toBeCloseTo((x - originX) / unitsPerPx, 6);
      expect(py).toBeCloseTo((originY - y) / unitsPerPx, 6);
    }
  });

  it("bounds the art exactly", () => {
    const [[south, west], [north, east]] = MAP_BOUNDS;
    expect(toPixel([north, west])).toEqual([0, 0]);
    const [px, py] = toPixel([south, east]);
    expect(px).toBeCloseTo(width, 6);
    expect(py).toBeCloseTo(height, 6);
    expect(MAP_SIZE).toEqual([width, height]);
  });

  it("contains every place's in-game marker", () => {
    for (const p of PLACES) expect(inBounds(fromGame(...PLACE_MARKERS[p.id])), p.id).toBe(true);
  });

  it("contains every point of the game's roads", () => {
    const points = [
      ...ROAD_NETWORK_GAME.nodes.map((n): [number, number] => [n.x, n.y]),
      ...ROAD_NETWORK_GAME.edges.flatMap((e) => e.points),
    ];
    expect(points.length).toBeGreaterThan(100);
    for (const [x, y] of points) expect(inBounds(fromGame(x, y)), `${x}, ${y}`).toBe(true);
  });

  it("zooms one step past full resolution, never below the fit", () => {
    expect(maxZoomFor(-5.5)).toBe(1);
    expect(maxZoomFor(2)).toBe(2);
  });

  it("draws a path's pieces at their game positions", () => {
    const lines: [number, number][][] = [
      [
        [20000, -10000],
        [20100, -10100],
      ],
      [[0, 5]],
    ];
    expect(linesFromGame(lines)).toEqual([
      [
        [-10000, 20000],
        [-10100, 20100],
      ],
      [[5, 0]],
    ]);
  });
});

describe("tiles", () => {
  it("serve each light from its own Cloudflare Pages site, credited to UESP", () => {
    expect(TILES_URLS.day).toBe("https://skyrim-satellite.pages.dev");
    expect(TILES_URLS.day).not.toBe(TILES_URLS.night);
    for (const light of ["day", "night"] as const) {
      const tiles = tilesFor(light);
      expect(tiles.url).toBe(`${TILES_URLS[light]}/{z}/{x}/{y}.webp`);
      expect(tiles.attribution).toContain("UESP");
    }
  });

  it("differ between the lights only in where they are served", () => {
    const { url: dayUrl, ...day } = tilesFor("day");
    const { url: nightUrl, ...night } = tilesFor("night");
    expect(night).toEqual(day);
    expect(nightUrl).not.toBe(dayUrl);
    expect(day.tileSize).toBe(SATELLITE_VIEW.tileSize);
  });
});

describe("containZoom / coverZoom on the map", () => {
  it("fits the art", () => {
    expect(containZoom(width / 32, height / 32, MAP_SIZE)).toBe(-5);
    expect(containZoom(1200, 900, MAP_SIZE)).toBeCloseTo(Math.log2(900 / 45000), 12); // height-bound
  });

  it("covers the container with the art", () => {
    expect(coverZoom(width / 32, height / 32, MAP_SIZE)).toBe(-5);
    expect(coverZoom(1200, 900, MAP_SIZE)).toBeCloseTo(Math.log2(1200 / 54000), 12); // width-bound
  });
});

describe("toGame", () => {
  it("undoes fromGame", () => {
    expect(toGame(...fromGame(174159, -91256))).toEqual([174159, -91256]);
  });
});
