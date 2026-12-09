import { Moon, Sun, type LucideIcon } from "lucide-react";
import {
  MAP_STYLE_LABEL,
  MAP_STYLES,
  REALISTIC_LIGHT_LABEL,
  REALISTIC_LIGHTS,
  type MapStyle,
  type RealisticLight,
} from "@/lib/map-style";
import { cn } from "@/lib/utils";

const LIGHT_ICON: Record<RealisticLight, LucideIcon> = { day: Sun, night: Moon };

const BUTTON = "h-6 font-cinzel text-[10px] uppercase tracking-wider text-sky-muted hover:text-sky-gold";

interface Props {
  style: MapStyle;
  onStyleChange: (s: MapStyle) => void;
  light: RealisticLight;
  onLightChange: (l: RealisticLight) => void;
}

/**
 * "Canvas | Realistic" over the map's top-right corner, on a dark ground that edges it all round.
 * While Realistic is chosen, its block extends below it with a sun and a moon (the realistic map by
 * day or by night), edged the same way left, right and below: the ground runs on down around it.
 */
export function MapStyleSwitch({ style, onStyleChange, light, onLightChange }: Props) {
  return (
    <div role="group" aria-label="Map style" className="flex gap-1 bg-sky-bg p-1">
      {MAP_STYLES.map((s) => {
        const on = style === s;
        return (
          // flex: a button left inline would sit on a text line, which adds space above it.
          <div key={s} className="relative flex">
            <button
              type="button"
              aria-pressed={on}
              onClick={() => onStyleChange(s)}
              className={cn(BUTTON, "border border-sky-border px-1.5", on && "border-sky-gold text-sky-gold")}
            >
              {MAP_STYLE_LABEL[s]}
            </button>
            {s === "realistic" && on && (
              // Hung from the button's lower edge, over the bar's own bottom edging, and as wide as
              // the bar's edging on either side (gap-1 to the left, px-1 to the right).
              <div className="absolute -inset-x-1 top-full bg-sky-bg px-1 pb-1">
                <div role="group" aria-label="Light" className="flex border border-t-0 border-sky-gold">
                  {REALISTIC_LIGHTS.map((l) => {
                    const Icon = LIGHT_ICON[l];
                    return (
                      <button
                        key={l}
                        type="button"
                        aria-pressed={light === l}
                        aria-label={REALISTIC_LIGHT_LABEL[l]}
                        title={REALISTIC_LIGHT_LABEL[l]}
                        onClick={() => onLightChange(l)}
                        className={cn(BUTTON, "flex flex-1 items-center justify-center", light === l && "bg-sky-gold/15 text-sky-gold")}
                      >
                        <Icon className="size-3.5" aria-hidden />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
