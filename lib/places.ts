import type { Place } from "./types";
import placesJson from "./places.json";

/** Size of public/skyrim-world-map.jpg; all coordinates are pixels on it. */
export const MAP_WIDTH = 2048;
export const MAP_HEIGHT = 1536;

export const PLACES = placesJson as Place[];

export const PLACE_BY_ID: Record<string, Place> = Object.fromEntries(PLACES.map((p) => [p.id, p]));

export const CAPITAL_IDS: string[] = PLACES.filter((p) => p.kind === "capital").map((p) => p.id);
