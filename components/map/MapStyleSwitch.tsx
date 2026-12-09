import { MAP_STYLE_LABEL, MAP_STYLES, type MapStyle } from "@/lib/map-style";
import { cn } from "@/lib/utils";

/** "Canvas | Realistic": the map's look, shown over the map's top-right corner. */
export function MapStyleSwitch({ style, onChange }: { style: MapStyle; onChange: (s: MapStyle) => void }) {
  return (
    <div role="group" aria-label="Map style" className="flex gap-1 bg-sky-bg/80 p-1">
      {MAP_STYLES.map((s) => (
        <button
          key={s}
          type="button"
          aria-pressed={style === s}
          onClick={() => onChange(s)}
          className={cn(
            "h-6 border border-sky-border px-1.5 font-cinzel text-[10px] uppercase tracking-wider text-sky-muted hover:text-sky-gold",
            style === s && "border-sky-gold text-sky-gold",
          )}
        >
          {MAP_STYLE_LABEL[s]}
        </button>
      ))}
    </div>
  );
}
