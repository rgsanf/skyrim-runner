import { describe, expect, it } from "vitest";
import type { RoadNetwork } from "./types";
import { ROAD_NETWORK } from "./road-network";
import { shortestPath } from "./routing";
import { CAPITAL_ROAD_MILES, fitMilesPerPixel, skyrimMiles } from "./skyrim-miles";

const fx: RoadNetwork = {
  nodes: [
    { id: "A", x: 0, y: 0 },
    { id: "B", x: 30, y: 40 },
    { id: "C", x: 30, y: 140 },
  ],
  edges: [
    { a: "A", b: "B", points: [[0, 0], [30, 40]] },
    { a: "B", b: "C", points: [[30, 40], [30, 140]] },
  ],
};

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

describe("Skyrim miles", () => {
  it("has all 36 capital-to-capital distances from the travel-times post", () => {
    expect(CAPITAL_ROAD_MILES).toHaveLength(36);
    expect(CAPITAL_ROAD_MILES).toContainEqual(["whiterun", "windhelm", 40.17]);
    expect(CAPITAL_ROAD_MILES).toContainEqual(["riften", "falkreath", 51.95]);
  });

  it("fits miles per pixel by least squares through the origin", () => {
    // AB = 50px, BC = 100px; both pairs say 2 miles per pixel
    expect(fitMilesPerPixel(fx, [["A", "B", 100], ["B", "C", 200]])).toBeCloseTo(2);
  });

  it("agrees with the post's road distances on the traced network", () => {
    const errs = CAPITAL_ROAD_MILES.map(([a, b, miles]) => {
      const r = shortestPath(ROAD_NETWORK, a, b)!;
      return Math.abs(skyrimMiles(r.lengthPx) - miles) / miles;
    });
    expect(median(errs)).toBeLessThan(0.2);
  });
});
