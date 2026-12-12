import type { MapLight } from "@/lib/map-light";
import type { Unit } from "@/lib/units";

type Pt = [number, number];

export interface MapRun {
  id: string;
  color: string;
  /** A tracked run, with a recorded track (in its detail) to say when it passed each spot. */
  tracked: boolean;
  /** A tracked run's pauses, which its run clock skips (lib/run-clock.ts). */
  pauses?: [number, number][];
  emphasis: "newest" | "normal" | "dim" | "selected";
  /** Polyline pieces in game units: a tracked run's recorded path, or a logged run's route along the game's roads. */
  lines: Pt[][];
  /** The stretches of a tracked run's path walked with the belt stopped (in fights, mostly), drawn in a darker shade of its color. */
  stoppedLines?: Pt[][];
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
  /** A run's line clicked: select it, as from the run list. Lines aren't clickable without it. */
  onRunClick?: (runId: string) => void;
  /** Fit the map to these points whenever they change. */
  focus?: MapFocus | null;
  /** The map's light: UESP's render by day or by night (day by default). */
  light?: MapLight;
  /** The unit of the speed the hover dot gives (km by default). */
  unit?: Unit;
  /**
   * The pointer is on a tracked run's line: when the run passed there, seconds on its run clock,
   * each time it did (lib/run-clock.ts), or null when it leaves. For the speed chart to mark them.
   */
  onRunHover?: (hover: RunHover | null) => void;
}

/** When a tracked run passed the spot under the pointer, in whole seconds on its run clock. */
export interface RunHover {
  runId: string;
  clockSec: number[];
}
