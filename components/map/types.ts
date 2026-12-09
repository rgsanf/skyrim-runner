import type { MapStyle, RealisticLight } from "@/lib/map-style";
import type { Route } from "@/lib/routing";

type Pt = [number, number];

export interface MapRun {
  id: string;
  color: string;
  emphasis: "newest" | "normal" | "dim" | "selected";
  /** Polyline pieces in map pixels. */
  lines: Pt[][];
  /** The same path in game units (a tracked run's real path, a logged run's route on the game's roads): the realistic map draws it. */
  gameLines?: Pt[][];
  /** Fight markers (on-map fights only), in map pixels and, when known, game units. */
  fights: { px: Pt; game?: Pt | null; label: string }[];
}

/** Points for the map to fit, in map pixels and, when known, game units. */
export interface MapFocus {
  px: Pt[];
  game?: Pt[];
}

export interface SkyrimMapProps {
  runs: MapRun[];
  /** The run form's route, drawn dashed. */
  previewRoute?: Route | null;
  /** Places whose icons glow. */
  highlightPlaceIds: string[];
  onPlaceClick?: (placeId: string) => void;
  /** Fit the map to these points whenever they change. */
  focus?: MapFocus | null;
  /** The map art shown under everything else (realistic by default). */
  mapStyle?: MapStyle;
  /** The realistic map's light (ignored on the canvas). */
  realisticLight?: RealisticLight;
}
