import type { TrackedInfo } from "./tracked-types";

export type PlaceKind = "capital" | "town";

/** A place with an icon printed on the map. x/y = icon center; box = icon bbox [x0, y0, x1, y1]. */
export interface Place {
  id: string;
  name: string;
  kind: PlaceKind;
  x: number;
  y: number;
  box: [number, number, number, number];
}

/** Road network node: a place (id = place id) or a bare junction (id starts with "j-"). */
export interface RoadNode {
  id: string;
  x: number;
  y: number;
}

/**
 * A road segment between two nodes; points trace the printed road and include both ends. Roads the
 * map doesn't print (Ivarstead's) follow the in-game road instead (README, "Roads the map doesn't print").
 */
export interface RoadEdge {
  a: string;
  b: string;
  points: [number, number][];
}

export interface RoadNetwork {
  nodes: RoadNode[];
  edges: RoadEdge[];
}

/** What the owner submits for a run. */
export interface RunInput {
  date: string; // YYYY-MM-DD
  stops: string[]; // place ids, length >= 2
  durationSec: number;
  distanceMi: number;
  inclinePct?: number;
  calories?: number;
  avgHr?: number;
  notes?: string;
  color?: string;
}

/** A stored run. */
export interface Run {
  id: string;
  date: string;
  stops: string[];
  durationSec: number;
  distanceMi: number;
  inclinePct?: number;
  calories?: number;
  avgHr?: number;
  notes?: string;
  color: string;
  createdAt: string; // ISO timestamp
  kind?: "manual" | "tracked"; // absent means manual
  tracked?: TrackedInfo;
}
