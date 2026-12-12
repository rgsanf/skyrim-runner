"use client";

import dynamic from "next/dynamic";
import type { SkyrimMapProps } from "./types";

// Leaflet touches `window` on import, so the map only ever renders in the browser.
const SkyrimMapInner = dynamic(() => import("./SkyrimMapInner"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center bg-sky-bg">
      <p className="font-cinzel text-xs uppercase tracking-[0.3em] text-sky-muted">Unrolling the map…</p>
    </div>
  ),
});

export function SkyrimMap(props: SkyrimMapProps) {
  return <SkyrimMapInner {...props} />;
}

export type { MapRun, RunHover, SkyrimMapProps } from "./types";
