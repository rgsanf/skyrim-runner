"use client";

import L from "leaflet";
import type { Marker as LeafletMarker } from "leaflet";
import { useEffect, useMemo, useRef } from "react";
import { Marker, Pane, Tooltip } from "react-leaflet";
import { fromGame } from "@/lib/base-map";
import { PLACE_MARKERS } from "@/lib/game-map";
import { PLACES } from "@/lib/places";
import type { Place } from "@/lib/types";

interface Props {
  highlightPlaceIds: string[];
  onPlaceClick?: (placeId: string) => void;
}

const iconUrl = (place: Place) => (place.kind === "town" ? "/icons/town.webp" : `/icons/${place.id}.webp`);

/** Screen height of an icon, in pixels; the width follows the printed icon's shape. */
const ICON_HEIGHT = { capital: 44, town: 30 } as const;

/**
 * Each place's printed icon, cut out of the paper map's art (public/icons, by
 * scripts/extract_icons.py), as a marker of fixed size at the place's in-game map marker, in a pane
 * above the route lines, so routes pass under the icons. Every town is the same printed house, so
 * towns share one icon.
 */
export function PlaceIcons({ highlightPlaceIds, onPlaceClick }: Props) {
  const lit = new Set(highlightPlaceIds);
  return (
    <Pane name="icons" style={{ zIndex: 450 }}>
      {PLACES.map((p) => (
        <PlaceIcon key={p.id} place={p} lit={lit.has(p.id)} onClick={onPlaceClick} />
      ))}
    </Pane>
  );
}

interface IconProps {
  place: Place;
  lit: boolean;
  onClick?: (id: string) => void;
}

function PlaceIcon({ place, lit, onClick }: IconProps) {
  const ref = useRef<LeafletMarker>(null);
  // The latest click handler, without rebuilding the marker when it changes.
  const clickRef = useRef(onClick);
  useEffect(() => {
    clickRef.current = onClick;
  }, [onClick]);
  // react-leaflet doesn't update className after creation, so toggle it on the element.
  useEffect(() => {
    ref.current?.getElement()?.classList.toggle("is-lit", lit);
  }, [lit]);
  const position = useMemo(() => fromGame(...PLACE_MARKERS[place.id]), [place]);
  const [x0, y0, x1, y1] = place.box;
  const h = ICON_HEIGHT[place.kind];
  const w = Math.round((h * (x1 - x0)) / (y1 - y0));
  const icon = useMemo(
    () =>
      L.icon({
        iconUrl: iconUrl(place),
        iconSize: [w, h],
        iconAnchor: [w / 2, h / 2],
        className: "place-icon", // is-lit toggled above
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
