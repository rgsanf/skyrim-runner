import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAP_STYLE,
  DEFAULT_REALISTIC_LIGHT,
  MAP_STYLE_LABEL,
  MAP_STYLES,
  parseStoredMapStyle,
  parseStoredRealisticLight,
  REALISTIC_LIGHT_LABEL,
  REALISTIC_LIGHTS,
} from "./map-style";

describe("parseStoredMapStyle", () => {
  it("keeps canvas and realistic, and falls back to realistic for anything else", () => {
    expect(parseStoredMapStyle("canvas")).toBe("canvas");
    expect(parseStoredMapStyle("realistic")).toBe("realistic");
    for (const v of [null, "", "real", "Canvas", " canvas"]) expect(parseStoredMapStyle(v)).toBe("realistic");
    expect(DEFAULT_MAP_STYLE).toBe("realistic");
  });
});

describe("map styles", () => {
  it("are canvas then realistic, with their labels", () => {
    expect(MAP_STYLES).toEqual(["canvas", "realistic"]);
    expect(MAP_STYLE_LABEL).toEqual({ canvas: "Canvas", realistic: "Realistic" });
  });
});

describe("realistic light", () => {
  it("is day then night, with their labels, day by default", () => {
    expect(REALISTIC_LIGHTS).toEqual(["day", "night"]);
    expect(REALISTIC_LIGHT_LABEL).toEqual({ day: "Day", night: "Night" });
    expect(DEFAULT_REALISTIC_LIGHT).toBe("day");
  });

  it("keeps day and night, and falls back to day for anything else", () => {
    expect(parseStoredRealisticLight("day")).toBe("day");
    expect(parseStoredRealisticLight("night")).toBe("night");
    for (const v of [null, "", "Night", "dusk", " night"]) expect(parseStoredRealisticLight(v)).toBe("day");
  });
});
