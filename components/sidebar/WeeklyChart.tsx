"use client";

import { useState } from "react";
import { formatRunDate } from "@/lib/run-metrics";
import { distanceIn, type Unit, UNIT_TEXT } from "@/lib/units";
import { cn } from "@/lib/utils";

interface Props {
  weeks: { weekStart: string; miles: number }[]; // oldest first; the last is this week
  unit: Unit;
}

const PLOT_H = 72;
const shortDate = (iso: string) => formatRunDate(iso).split(",")[0]; // "Dec 1"

/** Distance per week as columns; each column's hover/focus readout gives its week and distance. */
export function WeeklyChart({ weeks, unit }: Props) {
  const dist = (mi: number) => `${Number(distanceIn(mi, unit).toFixed(1))} ${unit}`;
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(0, ...weeks.map((w) => w.miles));
  const last = weeks.length - 1;
  return (
    <section className="px-4 pt-4">
      <div className="flex items-baseline justify-between">
        <h2 className="font-cinzel text-[11px] uppercase tracking-[0.2em] text-sky-gold">{UNIT_TEXT[unit].perWeek}</h2>
        <span className="font-fell text-xs text-sky-muted">this week {dist(weeks[last]?.miles ?? 0)}</span>
      </div>
      <div className="relative mt-5 flex border-b border-sky-border" style={{ height: PLOT_H }} onPointerLeave={() => setActive(null)}>
        {weeks.map((w, i) => {
          const h = max > 0 ? Math.round((w.miles / max) * PLOT_H) : 0;
          const label = `${i === last ? "This week" : `Week of ${shortDate(w.weekStart)}`}: ${dist(w.miles)}`;
          return (
            <button
              key={w.weekStart}
              type="button"
              aria-label={label}
              className="relative flex h-full flex-1 cursor-default items-end justify-center outline-none"
              onPointerEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
            >
              {h > 0 && (
                <span
                  className={cn("block w-5 rounded-t-[4px] transition-colors", active === i ? "bg-sky-gold-bright" : "bg-sky-gold")}
                  style={{ height: h }}
                />
              )}
              {active === i && (
                <span
                  className={cn(
                    "pointer-events-none absolute z-10 whitespace-nowrap border border-sky-border bg-sky-bg px-1.5 py-0.5 font-cinzel text-[10px] tracking-wide text-sky-parchment",
                    i < 2 ? "left-0" : i > last - 2 ? "right-0" : "left-1/2 -translate-x-1/2",
                  )}
                  style={{ bottom: h + 6 }}
                >
                  {label}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className="mt-1 flex justify-between font-fell text-[11px] text-sky-muted">
        <span>{weeks[0] ? shortDate(weeks[0].weekStart) : ""}</span>
        <span>this week</span>
      </div>
    </section>
  );
}
