import { describe, expect, it } from "vitest";
import gameMarkers from "./game-markers.json";
import { PLACES } from "./places";

const markers = gameMarkers.markers as Record<string, number[]>;

describe("game map markers", () => {
  it("has a marker for every place", () => {
    for (const p of PLACES) expect(markers[p.id], p.id).toBeDefined();
  });

  it("markers are inside Tamriel", () => {
    for (const [id, [x, y]] of Object.entries(markers)) {
      expect(Math.abs(x), id).toBeLessThan(300000);
      expect(Math.abs(y), id).toBeLessThan(300000);
    }
  });

  it("places sit in the right order on the map", () => {
    expect(markers.solitude[1]).toBeGreaterThan(markers.whiterun[1]);
    expect(markers.windhelm[0]).toBeGreaterThan(markers.whiterun[0]);
    expect(markers.markarth[0]).toBeLessThan(markers.whiterun[0]);
  });
});
