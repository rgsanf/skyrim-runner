import { formatDuration, parseDuration } from "./run-metrics";
import { type Validation, validateRunInput } from "./run-validation";
import type { Run } from "./types";

/** The run form's fields as typed. `color: null` lets the server pick the next palette color. */
export interface RunFormFields {
  date: string;
  time: string;
  distance: string;
  incline: string;
  calories: string;
  avgHr: string;
  notes: string;
  color: string | null;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** The local calendar day as "YYYY-MM-DD". */
export function localIsoDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

const str = (n: number | undefined) => (n === undefined ? "" : String(n));

export function fieldsFromRun(run: Run | undefined, today: Date): RunFormFields {
  if (!run) {
    return { date: localIsoDate(today), time: "", distance: "", incline: "", calories: "", avgHr: "", notes: "", color: null };
  }
  return {
    date: run.date,
    time: formatDuration(run.durationSec),
    distance: String(run.distanceMi),
    incline: str(run.inclinePct),
    calories: str(run.calories),
    avgHr: str(run.avgHr),
    notes: run.notes ?? "",
    color: run.color,
  };
}

/** Blank → left out; anything else → a number (NaN if it isn't one, which the validator reports). */
const num = (s: string) => (s.trim() === "" ? undefined : Number(s.trim()));

/** Checks the form with the server's own rules, plus the time format only the form knows. */
export function formToInput(f: RunFormFields, stops: string[]): Validation {
  const durationSec = parseDuration(f.time);
  const v = validateRunInput({
    date: f.date,
    stops,
    durationSec: durationSec ?? undefined,
    distanceMi: num(f.distance),
    inclinePct: num(f.incline),
    calories: num(f.calories),
    avgHr: num(f.avgHr),
    notes: f.notes,
    color: f.color ?? undefined,
  });
  if (durationSec !== null) return v;
  const errors = v.ok ? {} : v.errors;
  return { ok: false, errors: { ...errors, durationSec: "Use mm:ss or h:mm:ss" } };
}
