import { formatDuration, parseDuration } from "./run-metrics";
import { type Validation, validateRunInput } from "./run-validation";
import type { Run } from "./types";
import { distanceFieldText, KM_PER_MI, toMiles, type Unit } from "./units";

/** The run form's fields as typed. `color: null` lets the server pick the next palette color. */
export interface RunFormFields {
  date: string;
  time: string;
  distance: string;
  incline: string;
  calories: string;
  notes: string;
  color: string | null;
  /** The unit `distance` is typed in: the page's unit when the form opened, fixed for the form's life. */
  unit: Unit;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** The local calendar day as "YYYY-MM-DD". */
export function localIsoDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

const str = (n: number | undefined) => (n === undefined ? "" : String(n));

/** The form's fields for a new run, or for editing `run`, with its distance in `unit`. */
export function fieldsFromRun(run: Run | undefined, today: Date, unit: Unit): RunFormFields {
  if (!run) {
    return { date: localIsoDate(today), time: "", distance: "", incline: "", calories: "", notes: "", color: null, unit };
  }
  return {
    date: run.date,
    time: formatDuration(run.durationSec),
    distance: distanceFieldText(run.distanceMi, unit),
    incline: str(run.inclinePct),
    calories: str(run.calories),
    notes: run.notes ?? "",
    color: run.color,
    unit,
  };
}

/** Blank → left out; anything else → a number (NaN if it isn't one, which the validator reports). */
const num = (s: string) => (s.trim() === "" ? undefined : Number(s.trim()));

/** The typed distance in miles. An edited run's distance left as shown keeps its exact miles. */
function typedMiles(text: string, unit: Unit, initial?: Run): number | undefined {
  if (initial && text.trim() === distanceFieldText(initial.distanceMi, unit)) return initial.distanceMi;
  const d = num(text);
  return d === undefined ? undefined : toMiles(d, unit);
}

/**
 * Checks the form with the server's own rules, plus the time format only the form knows. The
 * distance is typed in the form's own unit and checked as miles; `initial` is the run being edited.
 */
export function formToInput(f: RunFormFields, stops: string[], initial?: Run): Validation {
  const unit = f.unit;
  const durationSec = parseDuration(f.time);
  const checked = validateRunInput({
    date: f.date,
    stops,
    durationSec: durationSec ?? undefined,
    distanceMi: typedMiles(f.distance, unit, initial),
    inclinePct: num(f.incline),
    calories: num(f.calories),
    notes: f.notes,
    color: f.color ?? undefined,
  });
  const v: Validation =
    !checked.ok && unit === "km" && checked.errors.distanceMi
      ? { ok: false, errors: { ...checked.errors, distanceMi: `Enter a distance between 0 and ${(100 * KM_PER_MI).toFixed(1)} km` } }
      : checked;
  if (durationSec !== null) return v;
  const errors = v.ok ? {} : v.errors;
  return { ok: false, errors: { ...errors, durationSec: "Use mm:ss or h:mm:ss" } };
}
