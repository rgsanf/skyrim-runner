import { NextResponse, type NextRequest } from "next/server";
import type { Run } from "@/lib/types";
import { type RunStore, StoreNotConfiguredError, getRunStore } from "./run-store";

export const INVALID_JSON = Symbol("invalid json");

export async function readJson(req: NextRequest): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return INVALID_JSON;
  }
}

export const unauthorized = () => NextResponse.json({ error: "Not signed in" }, { status: 401 });

export const badJson = () => NextResponse.json({ errors: { form: "Invalid request" } }, { status: 400 });

/** Runs `fn` with the store; a missing database on Vercel becomes a 503. */
export async function withStore(fn: (store: RunStore) => Promise<Response>): Promise<Response> {
  let store: RunStore;
  try {
    store = getRunStore();
  } catch (err) {
    if (err instanceof StoreNotConfiguredError) {
      return NextResponse.json({ error: "Database not configured" }, { status: 503 });
    }
    throw err;
  }
  return fn(store);
}

/** Newest first: by date, then by when it was logged. */
export function sortRuns(runs: Run[]): Run[] {
  return [...runs].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}
