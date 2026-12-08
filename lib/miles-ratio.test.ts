import { describe, expect, it } from "vitest";
import markersJson from "./game-markers.json";
import { PLACES } from "./places";
import { pxPolylineGameMiles, storyVsGame } from "./miles-ratio";

const r0 = storyVsGame();

describe("storyVsGame", () => {
  const r = r0;
  it("covers all 36 capital pairs with positive game miles", () => {
    expect(r.pairs).toHaveLength(36);
    for (const p of r.pairs) expect(p.gameMi).toBeGreaterThan(0);
  });
  it("story miles are bigger than in-game miles on average", () => {
    expect(r.meanRatio).toBeGreaterThan(1);
  });
  it("reports a finite coefficient of variation", () => {
    expect(Number.isFinite(r.cv)).toBe(true);
  });
});

describe("pxPolylineGameMiles numerics", () => {
  it("matches the straight-line game distance between Whiterun and Riverwood within 10%", () => {
    const markers = (markersJson as unknown as { markers: Record<string, [number, number, number]> }).markers;
    const w = markers.whiterun, rv = markers.riverwood;
    const expected = Math.hypot(w[0] - rv[0], w[1] - rv[1]) / 112_640;
    const px = (id: string): [number, number] => {
      const p = PLACES.find((q) => q.id === id)!;
      return [p.x, p.y];
    };
    const got = pxPolylineGameMiles([px("whiterun"), px("riverwood")]);
    expect(Math.abs(got - expected) / expected).toBeLessThan(0.1);
  });
  it("mean ratio is in a sane range", () => {
    expect(r0.meanRatio).toBeGreaterThan(5);
    expect(r0.meanRatio).toBeLessThan(100);
  });
});
