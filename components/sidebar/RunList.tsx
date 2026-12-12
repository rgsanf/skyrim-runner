"use client";

import { Eye, EyeOff, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ReactNode } from "react";
import { stopNames, trackedListLabel } from "@/lib/page-view";
import type { Route } from "@/lib/routing";
import { formatDuration, formatRunDate, runTimeSec } from "@/lib/run-metrics";
import type { Run } from "@/lib/types";
import { distanceIn, formatSpeed, type Unit } from "@/lib/units";
import { cn } from "@/lib/utils";

interface Props {
  runs: Run[];
  unit: Unit;
  routeById: Map<string, Route | null>;
  hiddenIds: ReadonlySet<string>;
  selectedRunId: string | null;
  isOwner: boolean;
  loading: boolean;
  error: string | null;
  onToggleHidden: (id: string) => void;
  onSelect: (id: string) => void;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  /** Rendered under the selected run's row when it is a tracked run. */
  renderDetails?: (run: Run) => ReactNode;
}

function details(run: Run, unit: Unit): string {
  const parts = [
    `${Number(distanceIn(run.distanceMi, unit).toFixed(2))} ${unit}`,
    formatDuration(runTimeSec(run)),
    formatSpeed(run.distanceMi, run.durationSec, unit),
  ];
  if (run.inclinePct !== undefined) parts.push(`${run.inclinePct}% incline`);
  return parts.join(" · ");
}

export function RunList(p: Props) {
  return (
    <section className="px-4 pb-4 pt-5">
      <h2 className="font-cinzel text-[11px] uppercase tracking-[0.2em] text-sky-gold">Runs</h2>
      {p.error && <p className="mt-2 font-fell text-sm text-red-300">{p.error}</p>}
      {p.loading && <p className="mt-2 font-fell text-sm text-sky-muted">Loading runs…</p>}
      {!p.loading && !p.error && p.runs.length === 0 && (
        <p className="mt-2 font-fell text-sm text-sky-muted">
          No runs logged yet.
          {p.isOwner ? " Use “+ Log Run” to add your first." : ""}
        </p>
      )}
      <ul className="mt-2 divide-y divide-sky-border/60">
        {p.runs.map((run) => {
          const hidden = p.hiddenIds.has(run.id);
          const selected = p.selectedRunId === run.id;
          const tracked = run.kind === "tracked" && Boolean(run.tracked);
          const noRoute = !tracked && !p.routeById.get(run.id);
          return (
            <li key={run.id} data-run-id={run.id} className="py-2">
              <div className={cn("flex items-start gap-1", hidden && "opacity-50")}>
                <button
                  type="button"
                  onClick={() => p.onSelect(run.id)}
                  aria-pressed={selected}
                  className={cn(
                    "flex min-w-0 flex-1 items-start gap-2 px-1 py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-sky-gold/60",
                    selected && "bg-sky-gold/10 ring-1 ring-sky-gold/50",
                  )}
                >
                  <span className="mt-1 size-3 shrink-0 border border-sky-parchment/40" style={{ background: run.color }} />
                  <span className="min-w-0">
                    <span className="block font-cinzel text-[13px] leading-snug text-sky-parchment">
                      {tracked ? trackedListLabel(run) : stopNames(run.stops)}
                    </span>
                    <span className="block font-fell text-xs text-sky-muted">
                      {formatRunDate(run.date)}
                      {tracked && (
                        <span className="ml-1.5 border border-sky-border px-1 font-cinzel text-[9px] uppercase tracking-wider">
                          Tracked
                        </span>
                      )}
                      {" · "}
                      {details(run, p.unit)}
                    </span>
                    {noRoute && <span className="block font-fell text-xs italic text-red-300">route unavailable</span>}
                  </span>
                </button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => p.onToggleHidden(run.id)}
                  aria-label={hidden ? "Show on map" : "Hide from map"}
                  title={hidden ? "Show on map" : "Hide from map"}
                >
                  {hidden ? <EyeOff /> : <Eye />}
                </Button>
                {p.isOwner && (
                  <>
                    <Button variant="ghost" size="icon-xs" onClick={() => p.onEdit(run.id)} aria-label="Edit run" title="Edit">
                      <Pencil />
                    </Button>
                    <Button variant="ghost" size="icon-xs" onClick={() => p.onDelete(run.id)} aria-label="Delete run" title="Delete">
                      <Trash2 />
                    </Button>
                  </>
                )}
              </div>
              {selected && tracked && p.renderDetails?.(run)}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
