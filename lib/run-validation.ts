import type { RunInput } from "./types";
import { PLACE_BY_ID } from "./places";
import { ROAD_NETWORK } from "./road-network";
import { routeForStops } from "./routing";

export type Validation = { ok: true; value: RunInput } | { ok: false; errors: Record<string, string> };

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function validDate(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

/** Shared rules for the two owner-editable fields; adds to `errors`, returns the cleaned notes. */
export function checkNotesAndColor(i: Record<string, unknown>, errors: Record<string, string>): { notes?: string } {
  let notes: string | undefined;
  if (i.notes !== undefined && i.notes !== null) {
    if (typeof i.notes !== "string") errors.notes = "Notes must be text";
    else {
      notes = i.notes.trim() || undefined;
      if (notes && notes.length > 1000) errors.notes = "Notes are limited to 1000 characters";
    }
  }

  if (i.color !== undefined && i.color !== null && (typeof i.color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(i.color))) {
    errors.color = "Pick a color";
  }
  return { notes };
}

/** Validates the body of an owner edit to a tracked run: only notes and color are taken. */
export function validateTrackedEdit(
  input: unknown,
): { ok: true; value: { notes?: string; color?: string } } | { ok: false; errors: Record<string, string> } {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, errors: { form: "Expected a run" } };
  }
  const i = input as Record<string, unknown>;
  const errors: Record<string, string> = {};
  const { notes } = checkNotesAndColor(i, errors);
  if (Object.keys(errors).length) return { ok: false, errors };
  const value: { notes?: string; color?: string } = {};
  if (notes) value.notes = notes;
  if (typeof i.color === "string") value.color = i.color;
  return { ok: true, value };
}

/** Checks a run submitted by the owner; unknown fields are dropped, blank notes omitted. */
export function validateRunInput(input: unknown): Validation {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, errors: { form: "Expected a run" } };
  }
  const i = input as Record<string, unknown>;
  const errors: Record<string, string> = {};

  if (!validDate(i.date)) errors.date = "Pick a valid date";

  const stops = i.stops;
  if (!Array.isArray(stops) || stops.length < 2 || !stops.every((s) => typeof s === "string")) {
    errors.stops = "Pick at least two stops";
  } else if (stops.some((s) => !PLACE_BY_ID[s])) {
    errors.stops = "Unknown place";
  } else if (stops.some((s, k) => k > 0 && s === stops[k - 1])) {
    errors.stops = "The same stop twice in a row";
  } else if (!routeForStops(ROAD_NETWORK, stops)) {
    errors.stops = "No road connects those stops";
  }

  if (!isNum(i.durationSec) || !Number.isInteger(i.durationSec) || i.durationSec < 1 || i.durationSec > 86400) {
    errors.durationSec = "Enter a time";
  }
  if (!isNum(i.distanceMi) || i.distanceMi <= 0 || i.distanceMi > 100) {
    errors.distanceMi = "Enter a distance between 0 and 100 miles";
  }

  const optional: [keyof RunInput, number, number, boolean, string][] = [
    ["inclinePct", -5, 40, false, "Incline must be between -5 and 40%"],
    ["calories", 0, 10000, true, "Calories must be a whole number up to 10,000"],
    ["avgHr", 30, 250, true, "Heart rate must be a whole number from 30 to 250"],
  ];
  for (const [key, min, max, whole, msg] of optional) {
    const v = i[key];
    if (v === undefined || v === null) continue;
    if (!isNum(v) || v < min || v > max || (whole && !Number.isInteger(v))) errors[key] = msg;
  }

  const { notes } = checkNotesAndColor(i, errors);

  if (Object.keys(errors).length) return { ok: false, errors };

  const value: RunInput = {
    date: i.date as string,
    stops: stops as string[],
    durationSec: i.durationSec as number,
    distanceMi: i.distanceMi as number,
  };
  for (const [key] of optional) if (isNum(i[key])) (value as unknown as Record<string, number>)[key] = i[key] as number;
  if (notes) value.notes = notes;
  if (typeof i.color === "string") value.color = i.color;
  return { ok: true, value };
}
