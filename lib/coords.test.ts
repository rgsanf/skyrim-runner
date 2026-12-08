import { describe, expect, it } from "vitest";
import { containZoom, IMAGE_BOUNDS, MAP_VIEW, pixelToLatLng } from "./coords";
import { PLACES } from "./places";
import { ROAD_NETWORK } from "./road-network";

const [vx0, vy0, vx1, vy1] = MAP_VIEW;
const VIEW_W = vx1 - vx0;
const VIEW_H = vy1 - vy0;

describe("MAP_VIEW", () => {
  it("is the part of the map-unit frame the map art covers, in Leaflet bounds", () => {
    expect(IMAGE_BOUNDS).toEqual([pixelToLatLng(vx0, vy1), pixelToLatLng(vx1, vy0)]);
    expect(VIEW_W).toBeGreaterThan(0);
    expect(VIEW_H).toBeGreaterThan(0);
  });

  it("contains every place's icon box", () => {
    for (const p of PLACES) {
      const [x0, y0, x1, y1] = p.box;
      expect(x0, p.id).toBeGreaterThanOrEqual(vx0);
      expect(y0, p.id).toBeGreaterThanOrEqual(vy0);
      expect(x1, p.id).toBeLessThanOrEqual(vx1);
      expect(y1, p.id).toBeLessThanOrEqual(vy1);
    }
  });

  it("contains every road point", () => {
    const points = [
      ...ROAD_NETWORK.nodes.map((n): [number, number] => [n.x, n.y]),
      ...ROAD_NETWORK.edges.flatMap((e) => e.points),
    ];
    expect(points.length).toBeGreaterThan(100);
    for (const [x, y] of points) {
      expect(x).toBeGreaterThanOrEqual(vx0);
      expect(x).toBeLessThanOrEqual(vx1);
      expect(y).toBeGreaterThanOrEqual(vy0);
      expect(y).toBeLessThanOrEqual(vy1);
    }
  });
});

// Zoom z draws the map at 2^z screen pixels per map unit; zoomSnap is 0.25.
describe("containZoom", () => {
  it("is 0 when the container is exactly the map view's size", () => {
    expect(containZoom(VIEW_W, VIEW_H)).toBe(0);
  });

  it("goes negative when the container is smaller than the view (whole map still visible)", () => {
    expect(containZoom(VIEW_W / 2, VIEW_H / 2)).toBe(-1);
    expect(containZoom(VIEW_W * 0.7, VIEW_H * 0.7)).toBe(-0.75); // log2 0.7 = −0.51, snapped down
  });

  it("uses the tighter of width and height", () => {
    expect(containZoom(VIEW_W / 2, VIEW_H * 4)).toBe(-1); // width-bound
    expect(containZoom(VIEW_W * 4, VIEW_H / 4)).toBe(-2); // height-bound
  });

  it("goes positive when the container is larger than the view", () => {
    expect(containZoom(VIEW_W * 2, VIEW_H * 2)).toBe(1);
  });

  it("snaps down so the map never overflows", () => {
    const z = containZoom(1300, 900)!;
    expect(z * 4).toBe(Math.round(z * 4));
    expect(VIEW_W * 2 ** z).toBeLessThanOrEqual(1300);
    expect(VIEW_H * 2 ** z).toBeLessThanOrEqual(900);
  });

  it("is null before the container has a size", () => {
    expect(containZoom(0, 900)).toBeNull();
    expect(containZoom(1300, 0)).toBeNull();
  });
});
