import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_MAP_STYLE, MAP_STYLE_LABEL, MAP_STYLE_TILE_URL, MAP_STYLES, parseStoredMapStyle } from "./map-style";

describe("parseStoredMapStyle", () => {
  it("keeps canvas and realistic, and falls back to canvas for anything else", () => {
    expect(parseStoredMapStyle("canvas")).toBe("canvas");
    expect(parseStoredMapStyle("realistic")).toBe("realistic");
    for (const v of [null, "", "real", "Realistic", " canvas"]) expect(parseStoredMapStyle(v)).toBe("canvas");
    expect(DEFAULT_MAP_STYLE).toBe("canvas");
  });
});

describe("map styles", () => {
  it("are canvas then realistic, with their labels and tile folders", () => {
    expect(MAP_STYLES).toEqual(["canvas", "realistic"]);
    expect(MAP_STYLE_LABEL).toEqual({ canvas: "Canvas", realistic: "Realistic" });
    expect(MAP_STYLE_TILE_URL).toEqual({ canvas: "/map/{z}/{x}/{y}.webp", realistic: "/map-real/{z}/{x}/{y}.webp" });
  });

  it("the realistic tiles cover the same tiles as the canvas ones (same frame and zooms)", () => {
    const tiles = (dir: string) => {
      const root = path.join(process.cwd(), "public", dir);
      if (!existsSync(root)) return [];
      return readdirSync(root, { recursive: true, encoding: "utf8" })
        .filter((f) => f.endsWith(".webp"))
        .map((f) => f.split(path.sep).join("/"))
        .sort();
    };
    const canvas = tiles("map");
    expect(canvas.length).toBeGreaterThan(0);
    expect(tiles("map-real")).toEqual(canvas);
  });
});
