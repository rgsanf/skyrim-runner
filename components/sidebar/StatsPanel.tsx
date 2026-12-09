import { formatDuration } from "@/lib/run-metrics";
import type { Summary } from "@/lib/stats";
import { distanceIn, type Unit, UNIT_TEXT } from "@/lib/units";
import { cn } from "@/lib/utils";

function Tile({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className={cn("border border-sky-border bg-sky-bg/60 px-3 py-2", className)}>
      <div className="font-cinzel text-[10px] uppercase tracking-[0.18em] text-sky-muted">{label}</div>
      <div className="font-cinzel text-xl text-sky-parchment">{value}</div>
    </div>
  );
}

export function StatsPanel({ summary, unit }: { summary: Summary; unit: Unit }) {
  return (
    <section className="grid grid-cols-2 gap-2 px-4 pt-4">
      <Tile label={UNIT_TEXT[unit].runTotal} value={distanceIn(summary.distanceMi, unit).toFixed(1)} />
      <Tile label="Time" value={formatDuration(summary.durationSec)} />
      <Tile label={UNIT_TEXT[unit].story} value={distanceIn(summary.skyrimMi, unit).toFixed(1)} />
      <Tile label="Kills" value={String(summary.kills)} />
      <Tile label="Fights" value={String(summary.fights)} />
      <Tile label="Fight time" value={formatDuration(summary.fightSec)} />
    </section>
  );
}
