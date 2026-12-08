import type { Place } from "./types";
import placesJson from "./places.json";

/**
 * The map-unit frame: every coordinate in the app (places, roads, the game-position fit) is a
 * pixel position on the 2048×1536 UESP map it was measured on (scripts/data/uesp-skyrim-map.jpg).
 * The map shown is sharper art of the same map, registered to this frame and cut into tiles by
 * scripts/build_map.py.
 */
export const MAP_WIDTH = 2048;
export const MAP_HEIGHT = 1536;

export const PLACES = placesJson as Place[];

export const PLACE_BY_ID: Record<string, Place> = Object.fromEntries(PLACES.map((p) => [p.id, p]));

export const CAPITAL_IDS: string[] = PLACES.filter((p) => p.kind === "capital").map((p) => p.id);
