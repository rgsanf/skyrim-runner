import { describe, expect, it } from "vitest";
import { PLACE_MARKERS } from "./game-map";
import { PLACES } from "./places";

describe("game map markers", () => {
  it("has a marker for every place", () => {
    for (const p of PLACES) expect(PLACE_MARKERS[p.id], p.id).toBeDefined();
  });

  it("markers are inside Tamriel", () => {
    for (const [id, [x, y]] of Object.entries(PLACE_MARKERS)) {
      expect(Math.abs(x), id).toBeLessThan(300000);
      expect(Math.abs(y), id).toBeLessThan(300000);
    }
  });

  it("places sit in the right order on the map", () => {
    expect(PLACE_MARKERS.solitude[1]).toBeGreaterThan(PLACE_MARKERS.whiterun[1]);
    expect(PLACE_MARKERS.windhelm[0]).toBeGreaterThan(PLACE_MARKERS.whiterun[0]);
    expect(PLACE_MARKERS.markarth[0]).toBeLessThan(PLACE_MARKERS.whiterun[0]);
  });
});
