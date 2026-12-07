import { describe, expect, it } from "vitest";
import { containZoom } from "./coords";

// The map image is 2048×1536. Zoom z draws it at 2^z scale; zoomSnap is 0.25.
describe("containZoom", () => {
  it("is 0 when the container is exactly the image size", () => {
    expect(containZoom(2048, 1536)).toBe(0);
  });

  it("goes negative when the container is smaller than the image (whole map still visible)", () => {
    // 1600×1100: height-bound, scale 0.716 → log2 −0.48 → snapped down to −0.5 (image drawn 1448×1086).
    expect(containZoom(1600, 1100)).toBe(-0.5);
  });

  it("uses the tighter of width and height", () => {
    expect(containZoom(1024, 2000)).toBe(-1); // width-bound: 1024/2048 = 0.5
  });

  it("goes positive when the container is larger than the image", () => {
    expect(containZoom(4096, 3072)).toBe(1);
  });

  it("snaps down so the image never overflows", () => {
    const z = containZoom(1300, 900)!;
    expect(z * 4).toBe(Math.round(z * 4));
    expect(2048 * 2 ** z).toBeLessThanOrEqual(1300);
    expect(1536 * 2 ** z).toBeLessThanOrEqual(900);
  });

  it("is null before the container has a size", () => {
    expect(containZoom(0, 900)).toBeNull();
    expect(containZoom(1300, 0)).toBeNull();
  });
});
