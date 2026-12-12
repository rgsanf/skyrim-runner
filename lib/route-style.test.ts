import { describe, expect, it } from "vitest";
import { HIT_WEIGHT, OPACITY, routeStyle, STOPPED_EDGE, stoppedColor } from "./route-style";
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
    // WCAG relative luminance.
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };

    it("are a darker shade of the run's own color", () => {
      expect(stoppedColor("#1d6b3a")).toBe("#004720"); // Falkreath pine
      expect(stoppedColor("#9b1c1c")).toBe("#690107"); // blood red
      expect(stoppedColor("#1f4e9c")).toBe("#002c73"); // Solitude blue
      expect(stoppedColor("#a07a00")).toBe("#765900"); // old gold
      expect(stoppedColor("#9B1C1C")).toBe("#690107");
    });

    it("are darker than the run on every run color, each its own", () => {
      for (const c of RUN_COLORS) expect(luminance(stoppedColor(c))).toBeLessThan(luminance(c));
      expect(new Set(RUN_COLORS.map(stoppedColor)).size).toBe(RUN_COLORS.length);
    });

    it("are a displayable color for any run color, the lightest and darkest too", () => {
      for (const c of ["#ffffff", "#000000", "#ff00ff", "#00ff00"]) expect(stoppedColor(c)).toMatch(/^#[0-9a-f]{6}$/);
      expect(stoppedColor("#000000")).toBe("#000000");
    });
  });

  it("gives the line a strip to click wider than it is drawn, even hovered", () => {
    expect(HIT_WEIGHT).toBeGreaterThan(routeStyle("selected", true).weight + STOPPED_EDGE); // wider than core, halo and edge
  });
});
