// Derived run numbers and their display formats. Speed and pace are never stored.
import type { Run } from "./types";

/**
 * A run's Time: the treadmill's running time plus, on a tracked run, the seconds the belt stood
 * still in fights with a kill. Pace and speed use the running time alone.
 */
export function runTimeSec(run: Run): number {
  return run.durationSec + (run.tracked?.fightStopSec ?? 0);
}

export function speedMph(distanceMi: number, durationSec: number): number {
  return distanceMi / (durationSec / 3600);
}

export function paceSecPerMi(distanceMi: number, durationSec: number): number {
  return durationSec / distanceMi;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

export function formatDuration(sec: number): string {
  const total = Math.round(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${m}:${pad2(s)}`;
}

export function formatPace(secPerMi: number): string {
  const total = Math.round(secPerMi);
  return `${Math.floor(total / 60)}:${pad2(total % 60)} /mi`;
}

/**
 * Accepts "mm:ss", "h:mm:ss", or a bare number of minutes ("48").
 * Returns whole seconds, or null for anything else (including zero).
 */
export function parseDuration(text: string): number | null {
  const t = text.trim();
  let sec: number;
  if (/^\d+(\.\d+)?$/.test(t)) {
    sec = Math.round(Number(t) * 60);
  } else if (/^\d+:\d{1,2}$/.test(t)) {
    const [m, s] = t.split(":").map(Number);
    if (s > 59) return null;
    sec = m * 60 + s;
  } else if (/^\d+:\d{1,2}:\d{1,2}$/.test(t)) {
    const [h, m, s] = t.split(":").map(Number);
    if (m > 59 || s > 59) return null;
    sec = h * 3600 + m * 60 + s;
  } else {
    return null;
  }
  return sec > 0 ? sec : null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-04" → "Dec 4, 2026", read as a calendar day (no timezone shift). */
export function formatRunDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}
