"use client";

import L from "leaflet";
import { Marker, Tooltip } from "react-leaflet";
import { fromGame } from "@/lib/base-map";
import { routeStyle } from "@/lib/route-style";
import type { MapRun } from "./types";

const SIZE = 22;
const ICON = L.divIcon({
  className: "fight-marker", // replaces Leaflet's default white box
  html: `<img src="/icons/crossed-swords.svg" width="${SIZE}" height="${SIZE}" alt="" draggable="false" />`,
  iconSize: [SIZE, SIZE],
  iconAnchor: [SIZE / 2, SIZE / 2],
});

interface Props {
  fights: MapRun["fights"];
  emphasis: MapRun["emphasis"];
  /** Its run's line is hovered: the swords show at full strength with it. */
  hovered?: boolean;
}

/** Crossed swords on each of a tracked run's fights, in the middle of the ground it covered, above routes and place icons (marker pane). */
export function FightMarkers({ fights, emphasis, hovered = false }: Props) {
  const { opacity } = routeStyle(emphasis, hovered);
  return (
    <>
      {fights.map((f, i) => (
        <Marker key={i} position={fromGame(f.at[0], f.at[1])} icon={ICON} opacity={opacity} keyboard={false}>
          {/* Leaflet opens a tooltip on hover and, on touch devices, on tap of the marker. */}
          <Tooltip direction="top" offset={[0, -SIZE / 2]}>
            {f.label}
          </Tooltip>
        </Marker>
      ))}
    </>
  );
}
