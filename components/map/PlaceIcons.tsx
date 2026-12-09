"use client";

import L from "leaflet";
import type { ImageOverlay as LeafletImageOverlay, Marker as LeafletMarker } from "leaflet";
import { useEffect, useMemo, useRef } from "react";
import { ImageOverlay, Marker, Pane, Tooltip } from "react-leaflet";
import type { BaseMap } from "@/lib/base-map";
import { boxBounds, pixelToLatLng } from "@/lib/coords";
import { PLACE_MARKERS } from "@/lib/game-map";
import { PLACES } from "@/lib/places";
import type { Place } from "@/lib/types";

interface Props {
  base: BaseMap;
  highlightPlaceIds: string[];
  onPlaceClick?: (placeId: string) => void;
}

const iconUrl = (place: Place) => (place.kind === "town" ? "/icons/town.webp" : `/icons/${place.id}.webp`);

/**
 * Each place's printed icon, cut out of the paper map's art (public/icons, by
 * scripts/extract_icons.py), in a pane above the route lines, so routes pass under the icons. On
 * the canvas map it lies exactly over the original; on the realistic map it is a marker of fixed
 * size at the place's in-game map marker. Every town is the same printed house, so towns share one icon.
 */
export function PlaceIcons({ base, highlightPlaceIds, onPlaceClick }: Props) {
  const lit = new Set(highlightPlaceIds);
  const Icon = base.units === "map" ? PrintedIcon : MarkerIcon;
  return (
    <Pane name="icons" style={{ zIndex: 450 }}>
      {PLACES.map((p) => (
        <Icon key={p.id} base={base} place={p} lit={lit.has(p.id)} onClick={onPlaceClick} />
      ))}
    </Pane>
  );
}

interface IconProps {
  base: BaseMap;
  place: Place;
  lit: boolean;
  onClick?: (id: string) => void;
}

/** The latest click handler, without rebuilding the layer when it changes. */
function useClickRef(onClick?: (id: string) => void) {
  const clickRef = useRef(onClick);
  useEffect(() => {
    clickRef.current = onClick;
  }, [onClick]);
  return clickRef;
}

/** react-leaflet doesn't update className after creation, so toggle it on the element. */
function useLitClass(ref: { current: { getElement(): HTMLElement | undefined } | null }, lit: boolean) {
  useEffect(() => {
    ref.current?.getElement()?.classList.toggle("is-lit", lit);
  }, [ref, lit]);
}

function PrintedIcon({ place, lit, onClick }: IconProps) {
  const ref = useRef<LeafletImageOverlay>(null);
  const clickRef = useClickRef(onClick);
  useLitClass(ref, lit);
  // The name sits just above the icon's top edge, not over its middle.
  const [x0, y0, x1] = place.box;
  const labelAt = useMemo(() => pixelToLatLng((x0 + x1) / 2, y0), [x0, y0, x1]);
  return (
    <ImageOverlay
      ref={ref}
      url={iconUrl(place)}
      bounds={boxBounds(place.box)}
      interactive
      className={`place-icon${lit ? " is-lit" : ""}`}
      eventHandlers={{ click: () => clickRef.current?.(place.id) }}
    >
      {/* Its own pane: inside the icons pane a later icon could cover it. */}
      <Tooltip pane="tooltipPane" position={labelAt} direction="top" offset={[0, -2]}>
        {place.name}
      </Tooltip>
    </ImageOverlay>
  );
}

/** Screen height of a realistic-map icon, in pixels; the width follows the printed icon's shape. */
const MARKER_HEIGHT = { capital: 44, town: 30 } as const;

function MarkerIcon({ base, place, lit, onClick }: IconProps) {
  const ref = useRef<LeafletMarker>(null);
  const clickRef = useClickRef(onClick);
  useLitClass(ref, lit);
  const position = useMemo(() => {
    const marker = PLACE_MARKERS[place.id];
    return marker ? base.fromGame(marker[0], marker[1]) : base.fromPx(place.x, place.y);
  }, [base, place]);
  const [x0, y0, x1, y1] = place.box;
  const h = MARKER_HEIGHT[place.kind];
  const w = Math.round((h * (x1 - x0)) / (y1 - y0));
  const icon = useMemo(
    () =>
      L.icon({
        iconUrl: iconUrl(place),
        iconSize: [w, h],
        iconAnchor: [w / 2, h / 2],
        className: "place-icon on-realistic", // useLitClass adds is-lit
      }),
    [place, w, h],
  );
  return (
    <Marker
      ref={ref}
      pane="icons"
      position={position}
      icon={icon}
      keyboard={false}
      eventHandlers={{ click: () => clickRef.current?.(place.id) }}
    >
      <Tooltip pane="tooltipPane" direction="top" offset={[0, -h / 2]}>
        {place.name}
      </Tooltip>
    </Marker>
  );
}
