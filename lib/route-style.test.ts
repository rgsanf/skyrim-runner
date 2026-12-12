import { describe, expect, it } from "vitest";
import { HIT_WEIGHT, OPACITY, routeStyle, STOPPED_COLORS, stoppedColor } from "./route-style";
import { RUN_COLORS } from "./run-colors";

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

  describe("stoppedColor: the stretches walked with the belt stopped (in fights, mostly)", () => {
    it("are fight red on a run of any color far from red", () => {
      for (const c of ["#1f4e9c", "#1d6b3a", "#5b2a86", "#0f6e6e", "#3b2412", "#a07a00", "#2f5d8a"]) {
        expect(stoppedColor(c)).toBe(STOPPED_COLORS.red);
      }
    });

    it("are near black on a run whose own color is close to red, so they still stand out", () => {
      for (const c of ["#9b1c1c", "#b5530f", "#8e1b5c", "#9B1C1C"]) {
        expect(stoppedColor(c)).toBe(STOPPED_COLORS.dark);
      }
    });

    it("covers every run color", () => {
      expect(RUN_COLORS.every((c) => Object.values<string>(STOPPED_COLORS).includes(stoppedColor(c)))).toBe(true);
    });
  });

  it("gives the line a strip to click wider than it is drawn, even hovered", () => {
    expect(HIT_WEIGHT).toBeGreaterThan(routeStyle("selected", true).weight + 4); // wider than core and halo
  });
});
