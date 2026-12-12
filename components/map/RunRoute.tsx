"use client";

import { Polyline } from "react-leaflet";

// dim: the runs not selected while one is, and every run while the run form is open.
export const OPACITY = { newest: 1, selected: 1, normal: 0.6, dim: 0.45 } as const;

interface Props {
  /** Polyline pieces as Leaflet [lat, lng] on the base map shown. */
  positions: [number, number][][];
  color: string;
  emphasis: keyof typeof OPACITY;
  dashed?: boolean;
}

/** A run drawn as a light parchment halo under a colored core line. */
export function RunRoute({ positions: pieces, color, emphasis, dashed }: Props) {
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
