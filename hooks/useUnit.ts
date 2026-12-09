"use client";

import { useSyncExternalStore } from "react";
import { DEFAULT_UNIT, parseStoredUnit, type Unit, UNIT_STORAGE_KEY } from "@/lib/units";

const listeners = new Set<() => void>();
/** The choice made on this page when storage couldn't keep it (private mode, blocked storage). */
let unsaved: Unit | null = null;

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  window.addEventListener("storage", onChange); // another tab switched
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

function getSnapshot(): Unit {
  try {
    return unsaved ?? parseStoredUnit(window.localStorage.getItem(UNIT_STORAGE_KEY));
  } catch {
    return unsaved ?? DEFAULT_UNIT;
  }
}

// The server and the first client render use the default, so hydration agrees; the stored
// choice applies right after.
const getServerSnapshot = (): Unit => DEFAULT_UNIT;

function setUnit(u: Unit): void {
  try {
    window.localStorage.setItem(UNIT_STORAGE_KEY, u);
    unsaved = null;
  } catch {
    unsaved = u;
  }
  listeners.forEach((l) => l());
}

/** The display unit, remembered per browser (km until a choice is stored). */
export function useUnit(): [Unit, (u: Unit) => void] {
  return [useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot), setUnit];
}
