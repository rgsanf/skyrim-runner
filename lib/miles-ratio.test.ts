import { describe, expect, it } from "vitest";
import { storyVsGame } from "./miles-ratio";

describe("storyVsGame", () => {
  const r = storyVsGame();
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
