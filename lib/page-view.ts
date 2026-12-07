import type { MapRun } from "@/components/map/types";
import { ROAD_NETWORK } from "./road-network";
import { routeForStops } from "./routing";
import type { Run } from "./types";

/** Adds a stop clicked on the map; a click on the current last stop is ignored. */
export function appendStop(stops: string[], placeId: string): string[] {
  return stops[stops.length - 1] === placeId ? stops : [...stops, placeId];
}

interface MapView {
  hiddenIds: ReadonlySet<string>;
  selectedRunId: string | null;
  formOpen?: boolean;
  editingRunId?: string | null;
}

/**
 * The runs to draw: visible ones that still have a route. `runs` is newest first; the newest run
 * is emphasized. A selected run stands out and the rest dim; with the form open every run dims
 * (the preview route is the focus) and the run being edited is left out.
 */
export function mapRunsFor(runs: Run[], { hiddenIds, selectedRunId, formOpen, editingRunId }: MapView): MapRun[] {
  const out: MapRun[] = [];
  runs.forEach((run, i) => {
    if (hiddenIds.has(run.id) || run.id === editingRunId) return;
    const route = routeForStops(ROAD_NETWORK, run.stops);
    if (!route) return;
    const emphasis: MapRun["emphasis"] = formOpen
      ? "dim"
      : selectedRunId
        ? run.id === selectedRunId
          ? "selected"
          : "dim"
        : i === 0
          ? "newest"
          : "normal";
    out.push({ id: run.id, color: run.color, route, emphasis });
  });
  return out;
}

/** Places to light up: the form's stops while it's open, otherwise every stop of the visible runs. */
export function highlightFor(runs: Run[], hiddenIds: ReadonlySet<string>, formStops: string[] | null): string[] {
  if (formStops) return formStops;
  const lit = new Set<string>();
  for (const run of runs) if (!hiddenIds.has(run.id)) run.stops.forEach((s) => lit.add(s));
  return [...lit];
}
