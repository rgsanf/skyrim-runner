import type { RoadNetwork } from "./types";
import networkJson from "./road-network.json";

/** Roads traced from the map by scripts/trace_roads.py. Regenerate with that script. */
export const ROAD_NETWORK = networkJson as RoadNetwork;
