import { describe, expect, it } from "vitest";
import { DEFAULT_MAP_STYLE, MAP_STYLE_LABEL, MAP_STYLES, parseStoredMapStyle } from "./map-style";

describe("parseStoredMapStyle", () => {
  it("keeps canvas and realistic, and falls back to canvas for anything else", () => {
    expect(parseStoredMapStyle("canvas")).toBe("canvas");
    expect(parseStoredMapStyle("realistic")).toBe("realistic");
    for (const v of [null, "", "real", "Realistic", " canvas"]) expect(parseStoredMapStyle(v)).toBe("canvas");
    expect(DEFAULT_MAP_STYLE).toBe("canvas");
  });
});

describe("map styles", () => {
  it("are canvas then realistic, with their labels", () => {
    expect(MAP_STYLES).toEqual(["canvas", "realistic"]);
    expect(MAP_STYLE_LABEL).toEqual({ canvas: "Canvas", realistic: "Realistic" });
  });
});
