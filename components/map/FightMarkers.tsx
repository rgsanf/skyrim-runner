"use client";

import L from "leaflet";
import { Marker, Tooltip } from "react-leaflet";
import { pixelToLatLng } from "@/lib/coords";
import type { MapRun } from "./types";
import { OPACITY } from "./RunRoute";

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
}

/** Crossed swords where a tracked run had a fight, above routes and place icons (marker pane). */
export function FightMarkers({ fights, emphasis }: Props) {
  return (
    <>
      {fights.map((f, i) => (
        <Marker key={i} position={pixelToLatLng(f.px[0], f.px[1])} icon={ICON} opacity={OPACITY[emphasis]} keyboard={false}>
          {/* Leaflet opens a tooltip on hover and, on touch devices, on tap of the marker. */}
          <Tooltip direction="top" offset={[0, -SIZE / 2]}>
            {f.label}
          </Tooltip>
        </Marker>
      ))}
    </>
  );
}
