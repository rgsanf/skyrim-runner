"use client";

import { Polyline } from "react-leaflet";
import { pixelToLatLng } from "@/lib/coords";
import type { Route } from "@/lib/routing";

const OPACITY = { newest: 1, selected: 1, normal: 0.6, dim: 0.25 } as const;

interface Props {
  route: Route;
  color: string;
  emphasis: keyof typeof OPACITY;
  dashed?: boolean;
}

/** A run drawn as a light parchment halo under a colored core line. */
export function RunRoute({ route, color, emphasis, dashed }: Props) {
  const positions = route.points.map(([x, y]) => pixelToLatLng(x, y));
  const opacity = OPACITY[emphasis];
  const weight = emphasis === "selected" ? 6 : 5;
  return (
    <>
      <Polyline
        positions={positions}
        interactive={false}
        pathOptions={{ color: "#f3e6c4", weight: weight + 4, opacity: 0.7 * opacity, lineCap: "round", lineJoin: "round" }}
      />
      <Polyline
        positions={positions}
        interactive={false}
        pathOptions={{
          color,
          weight,
          opacity,
          lineCap: "round",
          lineJoin: "round",
          dashArray: dashed ? "10 10" : undefined,
        }}
      />
    </>
  );
}
