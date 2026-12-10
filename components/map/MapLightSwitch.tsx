import { Moon, Sun, type LucideIcon } from "lucide-react";
import { MAP_LIGHT_LABEL, MAP_LIGHTS, type MapLight } from "@/lib/map-light";
import { cn } from "@/lib/utils";

const LIGHT_ICON: Record<MapLight, LucideIcon> = { day: Sun, night: Moon };

interface Props {
  light: MapLight;
  onChange: (l: MapLight) => void;
}

/** A sun and a moon over the map's top-right corner, on a dark ground that edges them all round: the map by day or by night. */
export function MapLightSwitch({ light, onChange }: Props) {
  return (
    <div role="group" aria-label="Light" className="flex gap-1 bg-sky-bg p-1">
      {MAP_LIGHTS.map((l) => {
        const Icon = LIGHT_ICON[l];
        const on = light === l;
        return (
          <button
            key={l}
            type="button"
            aria-pressed={on}
            aria-label={MAP_LIGHT_LABEL[l]}
            title={MAP_LIGHT_LABEL[l]}
            onClick={() => onChange(l)}
            className={cn(
              "flex h-6 w-7 items-center justify-center border border-sky-border text-sky-muted hover:text-sky-gold",
              on && "border-sky-gold text-sky-gold",
            )}
          >
            <Icon className="size-3.5" aria-hidden />
          </button>
        );
      })}
    </div>
  );
}
