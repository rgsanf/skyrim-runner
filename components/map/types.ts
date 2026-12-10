import type { MapLight } from "@/lib/map-light";

type Pt = [number, number];

export interface MapRun {
  id: string;
  color: string;
  emphasis: "newest" | "normal" | "dim" | "selected";
  /** Polyline pieces in game units: a tracked run's recorded path, or a logged run's route along the game's roads. */
  lines: Pt[][];
  /** Fight markers (on-map fights only), each where its fight ended, in game units. */
  fights: { at: Pt; label: string }[];
}

/** Points for the map to fit, in game units. */
export type MapFocus = Pt[];

export interface SkyrimMapProps {
  runs: MapRun[];
  /** The run form's route in game units, drawn dashed. */
  previewLine?: Pt[] | null;
  /** Places whose icons glow. */
  highlightPlaceIds: string[];
  onPlaceClick?: (placeId: string) => void;
  /** Fit the map to these points whenever they change. */
  focus?: MapFocus | null;
  /** The map's light: UESP's render by day or by night (day by default). */
  light?: MapLight;
}
