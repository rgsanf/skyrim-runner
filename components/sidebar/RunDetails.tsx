"use client";

import { useRunDetail } from "@/hooks/useRunDetail";
import { foeText, runFoes } from "@/lib/foes";
import { fightLine } from "@/lib/page-view";
import { runSeries } from "@/lib/run-clock";
import { formatDuration, runTimeSec } from "@/lib/run-metrics";
import type { Run } from "@/lib/types";
import { distanceIn, formatHeight, formatPace, formatSpeed, SPEED_UNIT, speedIn, type Unit } from "@/lib/units";
import { cn } from "@/lib/utils";
import { SpeedChart } from "./SpeedChart";

/** A stat: label, then its value (with optional smaller text after). */
function Tile({ label, value, sub, className }: { label: string; value: string; sub?: string; className?: string }) {
  return (
    <div className={cn("border border-sky-border bg-sky-bg/60 px-2 py-1.5", className)}>
      <div className="font-cinzel text-[10px] uppercase tracking-[0.18em] text-sky-muted">{label}</div>
      <div className="font-cinzel text-base text-sky-parchment">
        {value}
        {sub && <span className="ml-1.5 font-fell text-xs text-sky-muted">{sub}</span>}
      </div>
    </div>
  );
}

const int = (n: number) => Math.round(n).toLocaleString("en-US");
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The numbers, fights and speed chart of a tracked run, shown under its row in the list. marks:
 * times on the run clock for the chart to mark, when the run passed the spot under the map's pointer.
 */
export function RunDetails({ run, unit, marks }: { run: Run; unit: Unit; marks?: number[] }) {
  const t = run.tracked;
  const { detail, loading, error } = useRunDetail(t ? run.id : null);
  if (!t) return null;
  const foes = foeText(runFoes(t.fights).foes, t.kills);

  return (
    <div className="px-1 pb-2 pt-2">
      <div className="grid grid-cols-2 gap-1.5">
        <Tile className="col-span-2" label="Total time" value={formatDuration(runTimeSec(run))} />
        <Tile label="Pace" value={formatPace(run.distanceMi, run.durationSec, unit)} />
        <Tile label="Avg speed" value={formatSpeed(run.distanceMi, run.durationSec, unit)} />
        <Tile label="Run time" value={formatDuration(run.durationSec)} />
        <Tile label="Distance" value={`${distanceIn(run.distanceMi, unit).toFixed(2)} ${unit}`} />
        <Tile label="Fight time" value={formatDuration(t.fightStopSec ?? 0)} />
        <Tile label="Fights" value={String(t.fights.length)} sub={`${plural(t.kills, "kill", "kills")} · ${plural(t.hits, "hit", "hits")}`} />
        <Tile label="Elevation" value={formatHeight(t.climbFt, unit)} />
        {run.inclinePct !== undefined && <Tile label="Avg incline" value={`${run.inclinePct.toFixed(1)}%`} />}
        {run.calories !== undefined && <Tile label="Calories" value={int(run.calories)} />}
        {t.topSpeedMph !== undefined && <Tile label="Top speed" value={`${speedIn(t.topSpeedMph, unit).toFixed(1)} ${SPEED_UNIT[unit]}`} />}
      </div>

      {t.fights.length > 0 && (
        <div className="mt-3">
          <h3 className="font-cinzel text-[10px] uppercase tracking-[0.18em] text-sky-muted">Fights</h3>
          <p className="mt-1 font-fell text-xs text-sky-parchment">
            {plural(t.fights.length, "fight", "fights")} · {formatDuration(t.fightStopSec ?? 0)} · {plural(t.kills, "kill", "kills")} ·{" "}
            {plural(t.hits, "hit", "hits")}
          </p>
          {foes && <p className="mt-0.5 font-fell text-xs text-sky-parchment">{foes}</p>}
          <ul className="mt-1 space-y-0.5">
            {t.fights.map((f, i) => (
              <li key={i} className="font-fell text-xs text-sky-muted">
                {fightLine(f, t.pauses)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* On the run clock, as the fight list: the pauses (stops with no fight) left out. */}
      {detail && <SpeedChart series={runSeries(detail.series, t.pauses ?? [])} unit={unit} marks={marks} />}
      {loading && <p className="mt-3 font-fell text-xs text-sky-muted">Loading…</p>}
      {error && <p className="mt-3 font-fell text-xs italic text-sky-muted">Details not available</p>}
    </div>
  );
}
