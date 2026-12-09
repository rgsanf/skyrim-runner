import type { Unit } from "@/lib/units";
import { cn } from "@/lib/utils";

const UNITS: Unit[] = ["km", "mi"];

/** "km | mi": the display unit for the whole page. */
export function UnitSwitch({ unit, onChange }: { unit: Unit; onChange: (u: Unit) => void }) {
  return (
    <div role="group" aria-label="Units" className="flex gap-1">
      {UNITS.map((u) => (
        <button
          key={u}
          type="button"
          aria-pressed={unit === u}
          onClick={() => onChange(u)}
          className={cn(
            "h-6 border border-sky-border px-1.5 font-cinzel text-[10px] uppercase tracking-wider text-sky-muted hover:text-sky-gold",
            unit === u && "border-sky-gold text-sky-gold",
          )}
        >
          {u}
        </button>
      ))}
    </div>
  );
}
