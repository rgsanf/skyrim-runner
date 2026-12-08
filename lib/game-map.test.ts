import { describe, expect, it } from "vitest";
import { fitGameToMap, gameToMap } from "./game-map";
import markersJson from "./game-markers.json";
import { PLACES } from "./places";

const data = markersJson as unknown as {
  markers: Record<string, [number, number, number]>;
  allNamed: { name: string; x: number; y: number }[];
};

describe("fitGameToMap", () => {
  it("recovers an exact affine map", () => {
    const f = (x: number, y: number): [number, number] => [0.01 * x + 0.002 * y + 900, -0.011 * y + 0.001 * x + 700];
    const pairs = [];
    for (let i = 0; i < 8; i++) {
      const game: [number, number] = [(i * 37 - 120) * 1000, ((i * 53) % 11 - 5) * 20000];
      pairs.push({ game, px: f(...game) });
    }
    const fit = fitGameToMap(pairs);
    for (let i = 0; i < 10; i++) {
      const x = (i * 29 - 140) * 1000;
      const y = ((i * 7) % 10 - 5) * 15000;
      const [ex, ey] = f(x, y);
      const [ax, ay] = fit(x, y);
      expect(Math.abs(ax - ex)).toBeLessThan(1e-6);
      expect(Math.abs(ay - ey)).toBeLessThan(1e-6);
    }
  });
});

describe("gameToMap", () => {
  it("is exact at the control points", () => {
    for (const p of PLACES) {
      const [x, y, ] = data.markers[p.id];
      const [mx, my] = gameToMap(x, y);
      expect(Math.hypot(mx - p.x, my - p.y)).toBeLessThan(0.5);
    }
  });

  it("stays on the image for Tamriel markers", () => {
    for (const m of data.allNamed) {
      const [mx, my] = gameToMap(m.x, m.y);
      expect(mx).toBeGreaterThan(-200);
      expect(mx).toBeLessThan(2248);
      expect(my).toBeGreaterThan(-200);
      expect(my).toBeLessThan(1736);
    }
  });
});
