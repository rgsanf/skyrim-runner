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

// The same network in other units: every point scaled by 100 (the game network's role).
const fxGame: RoadNetwork = {
  nodes: fx.nodes.map((n) => ({ ...n, x: n.x * 100, y: n.y * 100 })),
  edges: fx.edges.map((e) => ({ ...e, points: e.points.map(([x, y]): [number, number] => [x * 100, y * 100]) })),
};
const times100 = (pts: [number, number][]) => pts.map(([x, y]): [number, number] => [x * 100, y * 100]);

describe("routes in game units", () => {
  it("carry the same edges' points from the game network, reversed where travelled backwards", () => {
    const r = shortestPath(fx, "C", "A", fxGame)!;
    expect(r.gamePoints).toEqual(times100(r.points));
    expect(r.lengthPx).toBeCloseTo(lenAB + lenBC);
  });

  it("are chosen by the paper network's lengths, whatever the game network's", () => {
    // Make the game's A–B–C road very long: the route still goes that way, as the paper's does.
    const longer: RoadNetwork = { ...fxGame, edges: fxGame.edges.map((e, k) => (k === 0 ? { ...e, points: [[0, 0], [500, 90000], [1000, 0]] } : e)) };
    const r = shortestPath(fx, "A", "C", longer)!;
    expect(r.placeIds).toEqual(["A", "B", "C"]);
    expect(r.gamePoints).toEqual([[0, 0], [500, 90000], [1000, 0], [2000, 0]]);
  });

  it("join leg by leg through every stop", () => {
    const r = routeForStops(fx, ["A", "C", "B"], fxGame)!;
    expect(r.gamePoints).toEqual(times100(r.points));
  });

  it("are left out without a game network", () => {
    expect(routeForStops(fx, ["A", "C"])).not.toHaveProperty("gamePoints");
  });
});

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

describe("a route through a node whose roads leave it together", () => {
  // From j-fork, the roads to E and W run north together for 30 before they part; S is south.
  const fork: RoadNetwork = {
    nodes: [
      { id: "j-fork", x: 0, y: 0 },
      { id: "E", x: 1000, y: 30 },
      { id: "W", x: -1000, y: 30 },
      { id: "S", x: 0, y: -40 },
    ],
    edges: [
      { a: "E", b: "j-fork", points: [[1000, 30], [0, 30], [0, 0]] },
      { a: "j-fork", b: "W", points: [[0, 0], [0, 30], [-1000, 30]] },
      { a: "j-fork", b: "S", points: [[0, 0], [0, -40]] },
    ],
  };

  it("turns where they part instead of going out and back", () => {
    const r = shortestPath(fork, "E", "W")!;
    expect(r.points.every(([, y]) => y > 29)).toBe(true);
    expect(r.points[0]).toEqual([1000, 30]);
    expect(r.points.at(-1)).toEqual([-1000, 30]);
  });

  it("does the same in the game network's units", () => {
    const game: RoadNetwork = {
      nodes: fork.nodes.map((n) => ({ ...n, x: n.x * 100, y: n.y * 100 })),
      edges: fork.edges.map((e) => ({ ...e, points: e.points.map(([x, y]): [number, number] => [x * 100, y * 100]) })),
    };
    expect(shortestPath(fork, "E", "W", game)!.gamePoints!.every(([, y]) => y > 2900)).toBe(true);
  });

  it("keeps a road that turns at the node", () => {
    expect(shortestPath(fork, "E", "S")!.points).toEqual([[1000, 30], [0, 30], [0, 0], [0, -40]]);
  });

  it("still goes out and back to a stop up the shared road", () => {
    const r = routeForStops(fork, ["E", "j-fork", "W"])!;
    expect(r.points).toContainEqual([0, 0]);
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
