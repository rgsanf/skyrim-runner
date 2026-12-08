"use client";

import type { ImageOverlay as LeafletImageOverlay } from "leaflet";
import { useEffect, useMemo, useRef } from "react";
import { ImageOverlay, Pane, Tooltip } from "react-leaflet";
import { boxBounds, pixelToLatLng } from "@/lib/coords";
import { PLACES } from "@/lib/places";
import type { Place } from "@/lib/types";

interface Props {
  highlightPlaceIds: string[];
  onPlaceClick?: (placeId: string) => void;
}

/**
 * Each place's printed icon, cut out of the map art (public/icons, by scripts/extract_icons.py)
 * and laid exactly over the original in a pane above the route lines, so routes pass under the
 * icons. Every town is the same printed house, so towns share one icon.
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

function PlaceIcon({ place, lit, onClick }: { place: Place; lit: boolean; onClick?: (id: string) => void }) {
  const ref = useRef<LeafletImageOverlay>(null);
  const clickRef = useRef(onClick);
  // The name sits just above the icon's top edge, not over its middle.
  const [x0, y0, x1] = place.box;
  const labelAt = useMemo(() => pixelToLatLng((x0 + x1) / 2, y0), [x0, y0, x1]);
  useEffect(() => {
    clickRef.current = onClick;
  }, [onClick]);

  // react-leaflet doesn't update className after creation, so toggle it on the element.
  useEffect(() => {
    ref.current?.getElement()?.classList.toggle("is-lit", lit);
  }, [lit]);

  return (
    <ImageOverlay
      ref={ref}
      url={place.kind === "town" ? "/icons/town.webp" : `/icons/${place.id}.webp`}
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
