import type { MapStyle } from "@/lib/map-style";
import type { Route } from "@/lib/routing";

export interface MapRun {
  id: string;
  color: string;
  emphasis: "newest" | "normal" | "dim" | "selected";
  /** Polyline pieces in map pixels. */
  lines: [number, number][][];
  /** Fight markers (on-map fights only). */
  fights: { px: [number, number]; label: string }[];
}

export interface SkyrimMapProps {
  runs: MapRun[];
  /** The run form's route, drawn dashed. */
  previewRoute?: Route | null;
  /** Places whose icons glow. */
  highlightPlaceIds: string[];
  onPlaceClick?: (placeId: string) => void;
  /** Fit the map to these points (map pixels) whenever they change. */
  focusPoints?: [number, number][] | null;
  /** The map art shown under everything else (canvas by default). */
  mapStyle?: MapStyle;
}
