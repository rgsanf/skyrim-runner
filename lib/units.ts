// Display units. Runs are stored in miles and feet; these convert and format them for the
// chosen unit, and turn a distance typed in that unit back into miles.

export type Unit = "km" | "mi";

export const DEFAULT_UNIT: Unit = "km";
/** Where each browser remembers its choice. */
export const UNIT_STORAGE_KEY = "skyrim-runner.unit";
export const KM_PER_MI = 1.609344;
export const M_PER_FT = 0.3048;

/** A stored choice: "km" or "mi", anything else (or nothing) is the default. */
export function parseStoredUnit(v: string | null): Unit {
  return v === "km" || v === "mi" ? v : DEFAULT_UNIT;
}

export function distanceIn(mi: number, unit: Unit): number {
  return unit === "km" ? mi * KM_PER_MI : mi;
}

/** A distance in `unit` as miles. */
export function toMiles(d: number, unit: Unit): number {
  return unit === "km" ? d / KM_PER_MI : d;
}

/** Feet as metres in km mode. */
export function heightIn(ft: number, unit: Unit): number {
  return unit === "km" ? ft * M_PER_FT : ft;
}

/** "884 ft" or "269 m". */
export function formatHeight(ft: number, unit: Unit): string {
  return `${Math.round(heightIn(ft, unit)).toLocaleString("en-US")} ${unit === "km" ? "m" : "ft"}`;
}

/** "5.0 mph" or "8.0 km/h". */
export function formatSpeed(distanceMi: number, durationSec: number, unit: Unit): string {
  return `${(distanceIn(distanceMi, unit) / (durationSec / 3600)).toFixed(1)} ${unit === "km" ? "km/h" : "mph"}`;
}

/** "8:00 /mi" or "4:58 /km". */
export function formatPace(distanceMi: number, durationSec: number, unit: Unit): string {
  const total = Math.round(durationSec / distanceIn(distanceMi, unit));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")} /${unit}`;
}

/** A run's distance as the form shows it: miles as stored, km to 2 decimals. */
export function distanceFieldText(mi: number, unit: Unit): string {
  return unit === "km" ? String(Number((mi * KM_PER_MI).toFixed(2))) : String(mi);
}

export const UNIT_TEXT: Record<
  Unit,
  {
    distance: string;
    runTotal: string;
    story: string;
    storyShort: string;
    perWeek: string;
    climbed: string;
    skyrimClimbed: string;
    formDistance: string;
  }
> = {
  km: {
    distance: "km",
    runTotal: "Km run",
    story: "Story km",
    storyShort: "story km",
    perWeek: "Km per week",
    climbed: "Meters climbed",
    skyrimClimbed: "Skyrim meters climbed",
    formDistance: "Distance (km)",
  },
  mi: {
    distance: "mi",
    runTotal: "Miles run",
    story: "Story miles",
    storyShort: "story mi",
    perWeek: "Miles per week",
    climbed: "Feet climbed",
    skyrimClimbed: "Skyrim feet climbed",
    formDistance: "Distance (mi)",
  },
};
