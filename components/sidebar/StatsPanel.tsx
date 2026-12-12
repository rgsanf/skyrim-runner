import { formatDuration } from "@/lib/run-metrics";
import type { Summary } from "@/lib/stats";
import { distanceIn, type Unit } from "@/lib/units";
import { cn } from "@/lib/utils";

/** A stat: label, then its value (with optional smaller text after). */
function Tile({ label, value, sub, className }: { label: string; value: string; sub?: string; className?: string }) {
  return (
    <div className={cn("border border-sky-border bg-sky-bg/60 px-3 py-2", className)}>
      <div className="font-cinzel text-[10px] uppercase tracking-[0.18em] text-sky-muted">{label}</div>
      <div className="font-cinzel text-xl text-sky-parchment">
        {value}
        {sub && <span className="ml-2 font-fell text-sm text-sky-muted">{sub}</span>}
      </div>
    </div>
  );
}

export function StatsPanel({ summary, unit }: { summary: Summary; unit: Unit }) {
  return (
    <section className="grid grid-cols-2 gap-2 px-4 pt-4">
      <Tile className="col-span-2" label="Time" value={formatDuration(summary.durationSec)} />
      <Tile label="Runs" value={String(summary.runs)} sub={formatDuration(summary.runSec)} />
      <Tile label="Distance" value={`${distanceIn(summary.distanceMi, unit).toFixed(1)} ${unit}`} />
      <Tile label="Fights" value={String(summary.fights)} sub={formatDuration(summary.fightSec)} />
      <Tile label="Kills" value={String(summary.kills)} sub={`${summary.hits} ${summary.hits === 1 ? "hit" : "hits"}`} />
    </section>
  );
}
