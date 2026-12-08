import { formatDuration } from "@/lib/run-metrics";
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
      <Tile label="Story miles" value={summary.skyrimMi.toFixed(1)} />
      <Tile label="In-game miles" value={summary.inGameMi.toFixed(1)} />
      <Tile label="Fights" value={String(summary.fights)} />
      <Tile label="Fight time" value={formatDuration(summary.fightSec)} />
      <Tile label="Kills" value={String(summary.kills)} className="col-span-2" />
    </section>
  );
}
