import { describe, expect, it } from "vitest";
import { CAPITAL_IDS, PLACES } from "./places";
import markers from "./game-markers.json";
import { ROAD_NETWORK, ROAD_NETWORK_GAME } from "./road-network";

const nodeById = Object.fromEntries(ROAD_NETWORK.nodes.map((n) => [n.id, n]));

function reachableFrom(start: string): Set<string> {
  const adj = new Map<string, string[]>();
  for (const e of ROAD_NETWORK.edges) {
    adj.set(e.a, [...(adj.get(e.a) ?? []), e.b]);
    adj.set(e.b, [...(adj.get(e.b) ?? []), e.a]);
  }
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    for (const next of adj.get(queue.shift()!) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}

describe("places", () => {
  it("has the 16 places with printed icons, 9 of them capitals", () => {
    expect(PLACES).toHaveLength(16);
    expect(CAPITAL_IDS).toHaveLength(9);
  });

  it("puts each place inside its own icon box", () => {
    for (const p of PLACES) {
      const [x0, y0, x1, y1] = p.box;
      expect(p.x).toBeGreaterThan(x0);
      expect(p.x).toBeLessThan(x1);
      expect(p.y).toBeGreaterThan(y0);
      expect(p.y).toBeLessThan(y1);
    }
  });
});

describe("road network", () => {
  it("has every place as a node at its icon center", () => {
    for (const p of PLACES) {
      expect(nodeById[p.id]).toMatchObject({ x: p.x, y: p.y });
    }
  });

  it("only uses junction ids starting with j- besides places", () => {
    const placeIds = new Set(PLACES.map((p) => p.id));
    for (const n of ROAD_NETWORK.nodes) {
      expect(placeIds.has(n.id) || n.id.startsWith("j-")).toBe(true);
    }
  });

  it("starts and ends every edge exactly at its nodes", () => {
    for (const e of ROAD_NETWORK.edges) {
      expect(nodeById[e.a]).toBeDefined();
      expect(nodeById[e.b]).toBeDefined();
      expect(e.points[0]).toEqual([nodeById[e.a].x, nodeById[e.a].y]);
      expect(e.points.at(-1)).toEqual([nodeById[e.b].x, nodeById[e.b].y]);
    }
  });

  it("connects every node to Whiterun", () => {
    expect(reachableFrom("whiterun").size).toBe(ROAD_NETWORK.nodes.length);
  });

  // Review finding: this edge once cut over the mountain drawing straight to the icon.
  it("brings the western road into Windhelm along the river to the bridge, not over the mountain", () => {
    const e = ROAD_NETWORK.edges.find((x) => new Set([x.a, x.b]).has("j-yorgrim") && new Set([x.a, x.b]).has("windhelm"))!;
    expect(e).toBeDefined();
    const passesNear = (px: number, py: number, r: number) => e.points.some(([x, y]) => Math.hypot(x - px, y - py) <= r);
    expect(passesNear(1590, 680, 8)).toBe(true); // the printed road south of the river, just before the bridge
    expect(e.points.some(([x, y]) => x > 1490 && x < 1565 && y < 650)).toBe(false); // the mountain drawing north of the river
  });
});

describe("road network in game units", () => {
  it("has the paper network's nodes and edges, in the same order", () => {
    expect(ROAD_NETWORK_GAME.nodes.map((n) => n.id)).toEqual(ROAD_NETWORK.nodes.map((n) => n.id));
    expect(ROAD_NETWORK_GAME.edges.map((e) => [e.a, e.b])).toEqual(ROAD_NETWORK.edges.map((e) => [e.a, e.b]));
  });

  it("puts every place at its map marker", () => {
    for (const p of PLACES) {
      const marker = markers.allNamed.find((m) => m.name === p.name)!;
      expect(ROAD_NETWORK_GAME.nodes.find((n) => n.id === p.id)).toMatchObject({ x: marker.x, y: marker.y });
    }
  });

  it("starts and ends every edge exactly at its nodes", () => {
    const at = Object.fromEntries(ROAD_NETWORK_GAME.nodes.map((n) => [n.id, [n.x, n.y]]));
    for (const e of ROAD_NETWORK_GAME.edges) {
      expect(e.points[0]).toEqual(at[e.a]);
      expect(e.points.at(-1)).toEqual(at[e.b]);
    }
  });
});
