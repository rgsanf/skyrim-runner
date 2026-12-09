import type { RoadNetwork } from "./types";
import networkJson from "./road-network.json";
import gameNetworkJson from "./road-network-game.json";

/** Roads traced from the map by scripts/trace_roads.py. Regenerate with that script. */
export const ROAD_NETWORK = networkJson as RoadNetwork;

/**
 * The same roads in game units, each following its road in the game (scripts/trace_game_roads.py,
 * from the game's road pieces, bridges and path-painted terrain). Its nodes and edges are
 * ROAD_NETWORK's, in the same order, so an edge index means the same road in both.
 */
export const ROAD_NETWORK_GAME = gameNetworkJson as RoadNetwork;
