"use client";

import { Polyline } from "react-leaflet";
import { pixelToLatLng } from "@/lib/coords";

export const OPACITY = { newest: 1, selected: 1, normal: 0.6, dim: 0.25 } as const;

interface Props {
  lines: [number, number][][];
  color: string;
  emphasis: keyof typeof OPACITY;
  dashed?: boolean;
}

/** A run drawn as a light parchment halo under a colored core line. */
export function RunRoute({ lines, color, emphasis, dashed }: Props) {
  const pieces = lines.map((line) => line.map(([x, y]) => pixelToLatLng(x, y)));
  const opacity = OPACITY[emphasis];
  const weight = emphasis === "selected" ? 6 : 5;
  return (
    <>
      {pieces.map((positions, i) => (
        <Polyline
          key={`halo-${i}`}
          positions={positions}
          interactive={false}
          pathOptions={{ color: "#f3e6c4", weight: weight + 4, opacity: 0.7 * opacity, lineCap: "round", lineJoin: "round" }}
        />
      ))}
      {pieces.map((positions, i) => (
        <Polyline
          key={`core-${i}`}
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
      ))}
    </>
  );
}
