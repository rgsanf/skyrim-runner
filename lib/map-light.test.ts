import { describe, expect, it } from "vitest";
import { DEFAULT_MAP_LIGHT, MAP_LIGHT_LABEL, MAP_LIGHT_STORAGE_KEY, MAP_LIGHTS, parseStoredMapLight } from "./map-light";

describe("map light", () => {
  it("is day or night, day by default, with their labels", () => {
    expect(MAP_LIGHTS).toEqual(["day", "night"]);
    expect(MAP_LIGHT_LABEL).toEqual({ day: "Day", night: "Night" });
    expect(DEFAULT_MAP_LIGHT).toBe("day");
  });

  it("keeps the key browsers already stored their choice under", () => {
    expect(MAP_LIGHT_STORAGE_KEY).toBe("skyrim-runner.realistic-light");
  });

  it("keeps day and night, and falls back to day for anything else", () => {
    expect(parseStoredMapLight("day")).toBe("day");
    expect(parseStoredMapLight("night")).toBe("night");
    for (const v of [null, "", "Night", "dusk", " night"]) expect(parseStoredMapLight(v)).toBe("day");
  });
});
