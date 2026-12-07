import { describe, expect, it } from "vitest";
import type { RoadNetwork } from "./types";
import { ROAD_NETWORK } from "./road-network";
import { routeForStops, shortestPath } from "./routing";

// A — B — C in a line (short), plus a long A → C detour through junction j-up; D isolated.
const A: [number, number] = [0, 0];
const B: [number, number] = [10, 0];
const C: [number, number] = [20, 0];
const fx: RoadNetwork = {
  nodes: [
    { id: "A", x: 0, y: 0 },
    { id: "B", x: 10, y: 0 },
    { id: "C", x: 20, y: 0 },
    { id: "j-up", x: 10, y: 50 },
    { id: "D", x: 99, y: 99 },
  ],
  edges: [
    { a: "A", b: "B", points: [A, [5, 1], B] },
    { a: "B", b: "C", points: [B, C] },
    { a: "A", b: "j-up", points: [A, [10, 50]] },
    { a: "j-up", b: "C", points: [[10, 50], C] },
  ],
};
const lenAB = Math.hypot(5, 1) * 2;
const lenBC = 10;

describe("shortestPath", () => {
  it("takes the shorter road and lists the places on it", () => {
    const r = shortestPath(fx, "A", "C")!;
    expect(r.placeIds).toEqual(["A", "B", "C"]);
    expect(r.lengthPx).toBeCloseTo(lenAB + lenBC);
  });

  it("reverses an edge's points when travelling it backwards", () => {
    const r = shortestPath(fx, "C", "A")!;
    expect(r.points[0]).toEqual(C);
    expect(r.points.at(-1)).toEqual(A);
    expect(r.points).toEqual([C, B, [5, 1], A]);
  });

  it("returns null when there's no road", () => {
    expect(shortestPath(fx, "A", "D")).toBeNull();
  });

  it("returns null for an unknown place", () => {
    expect(shortestPath(fx, "A", "nope")).toBeNull();
  });

  it("leaves junctions out of placeIds", () => {
    const detour: RoadNetwork = { ...fx, edges: fx.edges.filter((e) => e.b !== "B" && e.a !== "B") };
    expect(shortestPath(detour, "A", "C")!.placeIds).toEqual(["A", "C"]);
  });
});

describe("routeForStops", () => {
  it("joins the legs between consecutive stops without repeating joints", () => {
    const r = routeForStops(fx, ["A", "C", "B"])!;
    expect(r.lengthPx).toBeCloseTo(lenAB + lenBC + lenBC);
    expect(r.points).toEqual([A, [5, 1], B, C, B]);
    expect(r.placeIds).toEqual(["A", "B", "C", "B"]);
  });

  it("needs at least two stops", () => {
    expect(routeForStops(fx, ["A"])).toBeNull();
    expect(routeForStops(fx, [])).toBeNull();
  });

  it("returns null when any leg is unreachable or unknown", () => {
    expect(routeForStops(fx, ["A", "B", "D"])).toBeNull();
    expect(routeForStops(fx, ["A", "gone"])).toBeNull();
  });

  it("routes a real multi-stop run along the traced roads", () => {
    const r = routeForStops(ROAD_NETWORK, ["whiterun", "riverwood", "helgen", "falkreath"]);
    expect(r).not.toBeNull();
    expect(r!.placeIds[0]).toBe("whiterun");
    expect(r!.placeIds.at(-1)).toBe("falkreath");
    expect(r!.placeIds).toContain("riverwood");
    expect(r!.placeIds).toContain("helgen");
  });
});
