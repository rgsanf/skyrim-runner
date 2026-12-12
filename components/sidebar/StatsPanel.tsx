import { formatDuration } from "@/lib/run-metrics";
import type { Summary } from "@/lib/stats";
import { distanceIn, type Unit } from "@/lib/units";
import { cn } from "@/lib/utils";

/** A stat: label (with an optional note beside it), then its value (with optional smaller text after). */
function Tile({ label, note, value, sub, className }: { label: string; note?: string; value: string; sub?: string; className?: string }) {
  return (
    <div className={cn("border border-sky-border bg-sky-bg/60 px-3 py-2", className)}>
      <div className="flex items-baseline gap-2 font-cinzel text-[10px] uppercase tracking-[0.18em] text-sky-muted">
        {label}
        {note && <span className="tracking-normal text-sky-parchment/80">{note}</span>}
      </div>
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
      <Tile label="Runs" note={formatDuration(summary.runSec)} value={String(summary.runs)} />
      <Tile label="Distance" value={`${distanceIn(summary.distanceMi, unit).toFixed(1)} ${unit}`} />
      <Tile label="Fights" note={formatDuration(summary.fightSec)} value={String(summary.fights)} />
      <Tile label="Kills" value={String(summary.kills)} sub={`${summary.hits} ${summary.hits === 1 ? "hit" : "hits"}`} />
    </section>
  );
}
