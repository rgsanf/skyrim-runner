"use client";

import type { LatLng } from "leaflet";
import { memo } from "react";
import { Polyline } from "react-leaflet";
import { HALO_COLOR, HIT_WEIGHT, routeStyle, STOPPED_EDGE, stoppedColor } from "@/lib/route-style";
import type { MapRun } from "./types";

interface Props {
  id?: string;
  /** Polyline pieces as Leaflet [lat, lng] on the base map shown. */
  positions: [number, number][][];
  /** The stretches of it walked with the belt stopped (in fights, mostly), as [lat, lng]: drawn in a darker shade of its color, edged in parchment. */
  stopped?: [number, number][][];
  color: string;
  emphasis: MapRun["emphasis"];
  dashed?: boolean;
  hovered?: boolean;
  /** With these, the line takes clicks and hovers along an invisible strip HIT_WEIGHT px wide. */
  onClick?: (id: string) => void;
  onHover?: (id: string, at: LatLng) => void;
  onLeave?: (id: string, at: LatLng) => void;
}

/**
 * A run drawn as a light parchment halo under a colored core line. Where the belt stood still (in
 * fights, mostly), the core is a darker shade of the run's color with a solid parchment edge.
 */
export const RunRoute = memo(function RunRoute({
  id,
  positions: pieces,
  stopped = [],
  color,
  emphasis,
  dashed,
  hovered = false,
  onClick,
  onHover,
  onLeave,
}: Props) {
  const { opacity, weight, haloOpacity } = routeStyle(emphasis, hovered);
  const handlers =
    id && onClick
      ? {
          click: () => onClick(id),
          mouseover: (e: { latlng: LatLng }) => onHover?.(id, e.latlng),
          mousemove: (e: { latlng: LatLng }) => onHover?.(id, e.latlng),
          mouseout: (e: { latlng: LatLng }) => onLeave?.(id, e.latlng),
        }
      : null;
  return (
    <>
      {pieces.map((positions, i) => (
        <Polyline
          key={`halo-${i}`}
          positions={positions}
          interactive={false}
          pathOptions={{ color: HALO_COLOR, weight: weight + 4, opacity: haloOpacity, lineCap: "round", lineJoin: "round" }}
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
      {stopped.map((positions, i) => (
        <Polyline
          key={`stopped-edge-${i}`}
          positions={positions}
          interactive={false}
          pathOptions={{ color: HALO_COLOR, weight: weight + STOPPED_EDGE, opacity, lineCap: "round", lineJoin: "round" }}
        />
      ))}
      {stopped.map((positions, i) => (
        <Polyline
          key={`stopped-${i}`}
          positions={positions}
          interactive={false}
          pathOptions={{ className: "run-stopped", color: stoppedColor(color), weight, opacity, lineCap: "round", lineJoin: "round" }}
        />
      ))}
      {handlers &&
        pieces.map((positions, i) => (
          <Polyline
            key={`hit-${i}`}
            positions={positions}
            pathOptions={{ color, weight: HIT_WEIGHT, opacity: 0, lineCap: "round", lineJoin: "round" }}
            eventHandlers={handlers}
          />
        ))}
    </>
  );
});
