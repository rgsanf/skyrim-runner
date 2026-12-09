"use client";

import { useSyncExternalStore } from "react";

/**
 * A choice each browser remembers (localStorage under `key`), shared by every component that
 * uses the returned hook and kept in step across tabs. `parse` turns a stored string (or null)
 * into a valid choice; the server and the first client render use `fallback`, so hydration
 * agrees, and the stored choice applies right after.
 */
export function storedChoice<T extends string>(key: string, parse: (v: string | null) => T, fallback: T): () => [T, (v: T) => void] {
  const listeners = new Set<() => void>();
  /** The choice made on this page when storage couldn't keep it (private mode, blocked storage). */
  let unsaved: T | null = null;

  const subscribe = (onChange: () => void): (() => void) => {
    listeners.add(onChange);
    window.addEventListener("storage", onChange); // another tab switched
    return () => {
      listeners.delete(onChange);
      window.removeEventListener("storage", onChange);
    };
  };
  const getSnapshot = (): T => {
    try {
      return unsaved ?? parse(window.localStorage.getItem(key));
    } catch {
      return unsaved ?? fallback;
    }
  };
  const getServerSnapshot = (): T => fallback;
  const set = (v: T): void => {
    try {
      window.localStorage.setItem(key, v);
      unsaved = null;
    } catch {
      unsaved = v;
    }
    listeners.forEach((l) => l());
  };

  return function useChoice() {
    return [useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot), set];
  };
}
