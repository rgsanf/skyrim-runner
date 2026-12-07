import type { Route } from "@/lib/routing";

export interface MapRun {
  id: string;
  color: string;
  route: Route;
  emphasis: "newest" | "normal" | "dim" | "selected";
}

export interface SkyrimMapProps {
  runs: MapRun[];
  /** The run form's route, drawn dashed. */
  previewRoute?: Route | null;
  /** Places whose icons glow. */
  highlightPlaceIds: string[];
  onPlaceClick?: (placeId: string) => void;
  /** Fit the map to this route whenever it changes. */
  focusRoute?: Route | null;
}
