import { describe, expect, it } from "vitest";
import { centerInside, containZoom, coverZoom } from "./coords";

// A view this size at zoom 0; zoom z draws it 2^z times as large, and the map's zoom isn't snapped to steps.
const VIEW: [number, number] = [2188, 1216];
const [VIEW_W, VIEW_H] = VIEW;

describe("containZoom", () => {
  it("is 0 when the container is exactly the view's size", () => {
    expect(containZoom(VIEW_W, VIEW_H, VIEW)).toBe(0);
  });

  it("goes negative when the container is smaller than the view (whole view still visible)", () => {
    expect(containZoom(VIEW_W / 2, VIEW_H / 2, VIEW)).toBe(-1);
    expect(containZoom(VIEW_W * 0.7, VIEW_H * 0.7, VIEW)).toBeCloseTo(Math.log2(0.7), 12);
  });

  it("uses the tighter of width and height", () => {
    expect(containZoom(VIEW_W / 2, VIEW_H * 4, VIEW)).toBe(-1); // width-bound
    expect(containZoom(VIEW_W * 4, VIEW_H / 4, VIEW)).toBe(-2); // height-bound
  });

  it("goes positive when the container is larger than the view", () => {
    expect(containZoom(VIEW_W * 2, VIEW_H * 2, VIEW)).toBe(1);
  });

  it("fits the view exactly: one side touches, the other doesn't overflow", () => {
    for (const [w, h] of [[1300, 900], [390, 500], [1920, 700]]) {
      const z = containZoom(w, h, VIEW)!;
      const [dw, dh] = [VIEW_W * 2 ** z, VIEW_H * 2 ** z];
      expect(Math.min(w - dw, h - dh)).toBeCloseTo(0, 6);
      expect(dw).toBeLessThanOrEqual(w + 1e-6);
      expect(dh).toBeLessThanOrEqual(h + 1e-6);
    }
  });

  it("is null before the container has a size", () => {
    expect(containZoom(0, 900, VIEW)).toBeNull();
    expect(containZoom(1300, 0, VIEW)).toBeNull();
  });
});

describe("coverZoom", () => {
  it("is 0 when the container is exactly the view's size", () => {
    expect(coverZoom(VIEW_W, VIEW_H, VIEW)).toBe(0);
  });

  it("uses the looser of width and height, so the view fills both", () => {
    expect(coverZoom(VIEW_W / 2, VIEW_H * 4, VIEW)).toBe(2); // height-bound
    expect(coverZoom(VIEW_W * 4, VIEW_H / 4, VIEW)).toBe(2); // width-bound
  });

  it("fills the container exactly: one side matches, the other overflows, none falls short", () => {
    for (const [w, h] of [[1300, 900], [390, 500], [1920, 700]]) {
      const z = coverZoom(w, h, VIEW)!;
      const [dw, dh] = [VIEW_W * 2 ** z, VIEW_H * 2 ** z];
      expect(Math.min(dw - w, dh - h)).toBeCloseTo(0, 6);
      expect(dw).toBeGreaterThanOrEqual(w - 1e-6);
      expect(dh).toBeGreaterThanOrEqual(h - 1e-6);
      expect(z).toBeGreaterThanOrEqual(containZoom(w, h, VIEW)!);
    }
  });

  it("is null before the container has a size", () => {
    expect(coverZoom(0, 900, VIEW)).toBeNull();
    expect(coverZoom(1300, 0, VIEW)).toBeNull();
  });
});

describe("centerInside", () => {
  // One axis of the map on screen, 0 to 1000 px, and a view 200 px across.
  it("leaves a center whose view is inside the map", () => {
    expect(centerInside(500, 200, 0, 1000)).toBe(500);
    expect(centerInside(100, 200, 0, 1000)).toBe(100);
  });

  it("goes as near the center as the map's edge allows", () => {
    expect(centerInside(50, 200, 0, 1000)).toBe(100);
    expect(centerInside(-300, 200, 0, 1000)).toBe(100);
    expect(centerInside(980, 200, 0, 1000)).toBe(900);
    expect(centerInside(-990, 200, -1000, 0)).toBe(-900);
  });

  it("centers on the map when the view is wider than it", () => {
    expect(centerInside(10, 1200, 0, 1000)).toBe(500);
    expect(centerInside(900, 1000, 0, 1000)).toBe(500);
  });
});
