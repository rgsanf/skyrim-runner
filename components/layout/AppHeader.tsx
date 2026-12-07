"use client";

import { Button } from "@/components/ui/button";
import type { Summary } from "@/lib/stats";

interface Props {
  summary: Summary;
  showLogRun: boolean;
  onLogRun: () => void;
}

export function AppHeader({ summary, showLogRun, onLogRun }: Props) {
  const runs = `${summary.runs} ${summary.runs === 1 ? "run" : "runs"}`;
  const headline = `${runs} · ${summary.distanceMi.toFixed(1)} mi · ${summary.skyrimMi.toFixed(1)} Skyrim miles`;
  return (
    <header className="flex items-center justify-between gap-4 border-b border-sky-border bg-sky-surface px-4 py-2.5">
      <div className="min-w-0">
        <h1 className="font-cinzel text-lg font-bold uppercase tracking-[0.25em] text-sky-gold">Skyrim Runner</h1>
        <p className="truncate font-fell text-sm text-sky-muted">{headline}</p>
      </div>
      {showLogRun && (
        <Button onClick={onLogRun} className="font-cinzel uppercase tracking-[0.12em]">
          + Log Run
        </Button>
      )}
    </header>
  );
}
