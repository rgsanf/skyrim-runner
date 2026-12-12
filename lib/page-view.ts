import type { MapFocus, MapRun } from "@/components/map/types";
import { foeText } from "./foes";
import { PLACE_BY_ID } from "./places";
import { ROAD_NETWORK, ROAD_NETWORK_GAME } from "./road-network";
import { routeForStops } from "./routing";
import { runClock } from "./run-clock";
import type { Foe } from "./tracked-types";
import type { Run } from "./types";
import { SPEED_UNIT, speedIn, type Unit } from "./units";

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
    let lines: [number, number][][];
    const fights: MapRun["fights"] = [];
    if (run.kind === "tracked" && run.tracked) {
      lines = run.tracked.pathGame ?? [];
      for (const f of run.tracked.fights) if (f.game) fights.push({ at: f.game, label: fightLabel(f) });
      if (lines.length === 0 && fights.length === 0) return;
    } else {
      // Its route through the stops, along the roads as they run in the game.
      const points = routeForStops(ROAD_NETWORK, run.stops, ROAD_NETWORK_GAME)?.gamePoints;
      if (!points) return;
      lines = [points];
    }
    const emphasis: MapRun["emphasis"] = formOpen
      ? "dim"
      : selectedRunId
        ? run.id === selectedRunId
          ? "selected"
          : "dim"
        : i === 0
          ? "newest"
          : "normal";
    const tracked = run.kind === "tracked" && Boolean(run.tracked);
    out.push({
      id: run.id,
      color: run.color,
      tracked,
      ...(run.tracked?.pauses && { pauses: run.tracked.pauses }),
      emphasis,
      lines,
      ...(run.tracked?.pathStopped?.length && { stoppedLines: run.tracked.pathStopped }),
      fights,
    });
  });
  return out;
}

function clock(totalSec: number): string {
  const t = Math.max(0, Math.round(totalSec));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

type FightTimes = { startSec: number; endSec: number; stopSec?: number; kills: number; hits: number; foes?: Foe[] };

/**
 * "1:42 · 2 kills · 9 hits", or "1:42 · 2 Wolves · 9 hits" when the kills are named. The time is
 * the seconds the belt stood still in the fight (on a run stored before, until redrawn, how long it lasted).
 */
function fightSummary(f: FightTimes): string {
  const kills = foeText(f.foes, f.kills) ?? `${f.kills} ${f.kills === 1 ? "kill" : "kills"}`;
  const hits = `${f.hits} ${f.hits === 1 ? "hit" : "hits"}`;
  return `${clock(f.stopSec ?? f.endSec - f.startSec)} · ${kills} · ${hits}`;
}

/** "Fight · 1:42 · 2 kills · 9 hits" */
export function fightLabel(f: FightTimes): string {
  return `Fight · ${fightSummary(f)}`;
}

/** A time a run passed a spot: when, on its run clock, and the treadmill's reading then (none past its last). */
export interface PassReading {
  clockSec: number;
  reading: { mph: number; inclinePct: number } | null;
}

/**
 * "At 8:12 · 8.0 km/h · 2.5%": when a run passed a spot, with the treadmill's speed and incline
 * then, a line for each time it passed. The incline is left out on a run whose incline never rose
 * above 0, as the speed chart leaves it out.
 */
export function passLines(passes: PassReading[], unit: Unit, withIncline: boolean): string[] {
  return passes.map(({ clockSec, reading }) =>
    [
      `At ${clock(clockSec)}`,
      ...(reading ? [`${speedIn(reading.mph, unit).toFixed(1)} ${SPEED_UNIT[unit]}`] : []),
      ...(reading && withIncline ? [`${Number(reading.inclinePct.toFixed(1))}%`] : []),
    ].join(" · "),
  );
}

/**
 * "At 10:00 · 1:42 · 2 kills · 9 hits", plus " · off the map" when it has no map position. When
 * on the run clock: from the start less the run's pauses before it.
 */
export function fightLine(f: FightTimes & { game?: [number, number] | null }, pauses: readonly [number, number][] = []): string {
  return `At ${clock(runClock(f.startSec, pauses))} · ${fightSummary(f)}${f.game ? "" : " · off the map"}`;
}

export const stopNames = (stops: string[]) => stops.map((s) => PLACE_BY_ID[s]?.name ?? s).join(" → ");

/** The run list's title for a tracked run. */
export function trackedListLabel(run: Run): string {
  if ((run.tracked?.pathGame?.length ?? 0) === 0) return "Off the map";
  return run.stops.length === 0 ? "Wilderness" : stopNames(run.stops);
}

/** The points the map should fit to for the selected run, or null when there is nothing to fit. */
export function focusFor(runs: Run[], selectedRunId: string | null): MapFocus | null {
  if (!selectedRunId) return null;
  const run = runs.find((r) => r.id === selectedRunId);
  if (!run) return null;
  const points =
    run.kind === "tracked" && run.tracked
      ? (run.tracked.pathGame?.flat() ?? [])
      : (routeForStops(ROAD_NETWORK, run.stops, ROAD_NETWORK_GAME)?.gamePoints ?? []);
  return points.length >= 2 ? points : null;
}

/** Places to light up: the form's stops while it's open, otherwise every stop of the visible runs. */
export function highlightFor(runs: Run[], hiddenIds: ReadonlySet<string>, formStops: string[] | null): string[] {
  if (formStops) return formStops;
  const lit = new Set<string>();
  for (const run of runs) if (!hiddenIds.has(run.id)) run.stops.forEach((s) => lit.add(s));
  return [...lit];
}
