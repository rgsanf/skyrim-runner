import { CAPITAL_IDS } from "@/lib/places";
import { formatDuration, formatPace } from "@/lib/run-metrics";
import type { Summary } from "@/lib/stats";
import { cn } from "@/lib/utils";

function Tile({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className={cn("border border-sky-border bg-sky-bg/60 px-3 py-2", className)}>
      <div className="font-cinzel text-[10px] uppercase tracking-[0.18em] text-sky-muted">{label}</div>
      <div className="font-cinzel text-xl text-sky-parchment">{value}</div>
    </div>
  );
}

export function StatsPanel({ summary }: { summary: Summary }) {
  return (
    <section className="grid grid-cols-2 gap-2 px-4 pt-4">
      <Tile label="Miles run" value={summary.distanceMi.toFixed(1)} />
      <Tile label="Time" value={formatDuration(summary.durationSec)} />
      <Tile label="Avg pace" value={summary.paceSecPerMi === null ? "—" : formatPace(summary.paceSecPerMi)} />
      <Tile label="Holds visited" value={`${summary.holdsVisited} / ${CAPITAL_IDS.length}`} />
      <Tile label="Skyrim miles" value={summary.skyrimMi.toFixed(1)} className="col-span-2" />
    </section>
  );
}
