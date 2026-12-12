import { describe, expect, it } from "vitest";
import { HIT_WEIGHT, OPACITY, routeStyle } from "./route-style";

describe("routeStyle", () => {
  it("draws each emphasis at its own strength, the selected run wider", () => {
    expect(routeStyle("newest", false)).toEqual({ opacity: 1, weight: 5, haloOpacity: 0.7 });
    expect(routeStyle("normal", false)).toMatchObject({ opacity: OPACITY.normal, weight: 5 });
    expect(routeStyle("dim", false)).toMatchObject({ opacity: OPACITY.dim, weight: 5 });
    expect(routeStyle("selected", false)).toMatchObject({ opacity: 1, weight: 6 });
  });

  it("draws a hovered run at full strength and 2 px wider, its halo too", () => {
    expect(routeStyle("dim", true)).toEqual({ opacity: 1, weight: 7, haloOpacity: 0.7 });
    expect(routeStyle("normal", true)).toMatchObject({ opacity: 1, weight: 7 });
    expect(routeStyle("selected", true)).toMatchObject({ opacity: 1, weight: 8 });
  });

  it("gives the line a strip to click wider than it is drawn, even hovered", () => {
    expect(HIT_WEIGHT).toBeGreaterThan(routeStyle("selected", true).weight + 4); // wider than core and halo
  });
});
