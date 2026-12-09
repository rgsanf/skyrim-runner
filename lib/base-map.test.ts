import { describe, expect, it } from "vitest";
import {
  BASE_MAPS,
  CANVAS,
  gameViewOf,
  projectLines,
  projectPoint,
  realisticMap,
  REALISTIC_TILES_URLS,
  SATELLITE_VIEW,
  tilesFor,
  viewOn,
  type BaseMap,
} from "./base-map";
import { containZoom, coverZoom, pixelToLatLng } from "./coords";
import { gameToMap, PLACE_MARKERS } from "./game-map";
import { PLACES } from "./places";

const SAT = realisticMap("https://tiles.example/");
const { originX, originY, unitsPerPx, width, height } = SATELLITE_VIEW;

/** Leaflet CRS.Simple with the base map's transformation: latLng -> zoom-0 pixel. */
const toPixel = (base: BaseMap, [lat, lng]: [number, number]): [number, number] => {
  const [a, b, c, d] = base.transformation;
  return [a * lng + b, c * lat + d];
};

describe("realistic frame", () => {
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
      const [px, py] = toPixel(SAT, SAT.fromGame(x, y));
      expect(px).toBeCloseTo((x - originX) / unitsPerPx, 6);
      expect(py).toBeCloseTo((originY - y) / unitsPerPx, 6);
    }
  });

  it("bounds the art exactly", () => {
    const [[south, west], [north, east]] = SAT.bounds;
    expect(toPixel(SAT, [north, west])).toEqual([0, 0]);
    const [px, py] = toPixel(SAT, [south, east]);
    expect(px).toBeCloseTo(width, 6);
    expect(py).toBeCloseTo(height, 6);
    expect(SAT.size).toEqual([width, height]);
  });

  it("contains every place's in-game marker", () => {
    const [[south, west], [north, east]] = SAT.bounds;
    for (const p of PLACES) {
      const [lat, lng] = SAT.fromGame(...PLACE_MARKERS[p.id]);
      expect(lat, p.id).toBeGreaterThan(south);
      expect(lat, p.id).toBeLessThan(north);
      expect(lng, p.id).toBeGreaterThan(west);
      expect(lng, p.id).toBeLessThan(east);
    }
  });

  it("serves tiles below the given URL", () => {
    expect(SAT.tiles.url).toBe("https://tiles.example/{z}/{x}/{y}.webp");
    expect(SAT.tiles.attribution).toContain("UESP");
  });

  it("is the realistic style, its tiles on the Cloudflare Pages site (by day)", () => {
    expect(BASE_MAPS.canvas).toBe(CANVAS);
    expect(BASE_MAPS.realistic.id).toBe("realistic");
    expect(BASE_MAPS.realistic.tiles.url).toBe(`${REALISTIC_TILES_URLS.day}/{z}/{x}/{y}.webp`);
    expect(CANVAS.tiles.url).toBe("/map/{z}/{x}/{y}.webp");
  });

  it("serves each light from its own site, the rest of the tile layer unchanged", () => {
    expect(REALISTIC_TILES_URLS.day).not.toBe(REALISTIC_TILES_URLS.night);
    for (const light of ["day", "night"] as const) {
      const tiles = tilesFor(BASE_MAPS.realistic, light);
      expect(tiles).toEqual({ ...BASE_MAPS.realistic.tiles, url: `${REALISTIC_TILES_URLS[light]}/{z}/{x}/{y}.webp` });
    }
    // The paper map has one light.
    expect(tilesFor(CANVAS, "night")).toBe(CANVAS.tiles);
  });

  it("zooms one step past full resolution, never below the fit", () => {
    expect(SAT.maxZoom(-5.5)).toBe(1);
    expect(SAT.maxZoom(2)).toBe(2);
  });

  it("places map units through the inverse fit, exactly at the places", () => {
    for (const p of PLACES) {
      const [lat, lng] = SAT.fromPx(p.x, p.y);
      const [x, y] = PLACE_MARKERS[p.id];
      expect(Math.hypot(lng - x, lat - y), p.id).toBeLessThan(1);
    }
  });
});

describe("canvas frame", () => {
  it("is the map-unit frame, game positions through the fit", () => {
    expect(CANVAS.fromPx(100, 200)).toEqual(pixelToLatLng(100, 200));
    const [x, y] = PLACE_MARKERS.whiterun;
    expect(CANVAS.fromGame(x, y)).toEqual(pixelToLatLng(...gameToMap(x, y)));
    const [gx, gy] = CANVAS.toGame(...CANVAS.fromGame(x, y));
    expect(Math.hypot(gx - x, gy - y)).toBeLessThan(1);
  });

  it("measures its scale in game units locally (the paper map isn't to scale)", () => {
    for (const p of PLACES) {
      const s = CANVAS.gameUnitsPerPixel(...PLACE_MARKERS[p.id]);
      expect(s, p.id).toBeGreaterThan(50);
      expect(s, p.id).toBeLessThan(400);
    }
  });
});

describe("carrying a view between base maps", () => {
  const view = { center: [21941, -44792] as [number, number], unitsPerPixel: 20 };

  it("round-trips on each base map", () => {
    for (const base of [CANVAS, SAT]) {
      const { center, zoom } = viewOn(base, view);
      const back = gameViewOf(base, center, zoom);
      expect(Math.hypot(back.center[0] - view.center[0], back.center[1] - view.center[1]), base.id).toBeLessThan(1);
      expect(back.unitsPerPixel, base.id).toBeCloseTo(view.unitsPerPixel, 3);
    }
  });

  it("shows the same ground at the same size on both", () => {
    // 20 game units per screen pixel on the realistic map is 2^z = 8.192 / 20.
    expect(viewOn(SAT, view).zoom).toBeCloseTo(Math.log2(unitsPerPx / 20), 9);
    const paper = viewOn(CANVAS, view);
    expect(CANVAS.gameUnitsPerPixel(...view.center) / 2 ** paper.zoom).toBeCloseTo(20, 6);
  });
});

describe("projectLines / projectPoint", () => {
  const px: [number, number][][] = [
    [
      [1112, 796],
      [1120, 800],
    ],
  ];
  const game: [number, number][][] = [
    [
      [20000, -10000],
      [20100, -10100],
    ],
  ];

  it("draws the game path on the realistic map when there is one", () => {
    expect(projectLines(SAT, px, game)).toEqual([
      [
        [-10000, 20000],
        [-10100, 20100],
      ],
    ]);
    expect(projectPoint(SAT, [1112, 796], [20000, -10000])).toEqual([-10000, 20000]);
  });

  it("falls back to the map-unit path through the inverse fit", () => {
    expect(projectLines(SAT, px)).toEqual([px[0].map(([x, y]) => SAT.fromPx(x, y))]);
    expect(projectPoint(SAT, [1112, 796], null)).toEqual(SAT.fromPx(1112, 796));
  });

  it("always draws the map-unit path on the canvas map", () => {
    expect(projectLines(CANVAS, px, game)).toEqual([px[0].map(([x, y]) => pixelToLatLng(x, y))]);
    expect(projectPoint(CANVAS, [1112, 796], [20000, -10000])).toEqual(pixelToLatLng(1112, 796));
  });
});

describe("containZoom with a view size", () => {
  it("fits the realistic art", () => {
    expect(containZoom(width / 32, height / 32, [width, height])).toBe(-5);
    expect(containZoom(1200, 900, [width, height])).toBeCloseTo(Math.log2(900 / 45000), 12); // height-bound
  });

  it("covers the container with the realistic art", () => {
    expect(coverZoom(width / 32, height / 32, [width, height])).toBe(-5);
    expect(coverZoom(1200, 900, [width, height])).toBeCloseTo(Math.log2(1200 / 54000), 12); // width-bound
  });
});
