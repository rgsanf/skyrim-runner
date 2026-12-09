"use client";

import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect } from "react";
import { MapContainer, TileLayer, useMap } from "react-leaflet";
import { containZoom, IMAGE_BOUNDS, MAP_TILES, pixelToLatLng, ZOOM_SNAP } from "@/lib/coords";
import { DEFAULT_MAP_STYLE, MAP_STYLE_TILE_URL } from "@/lib/map-style";
import { FightMarkers } from "./FightMarkers";
import { PlaceIcons } from "./PlaceIcons";
import { RunRoute } from "./RunRoute";
import type { SkyrimMapProps } from "./types";

const DRAW_ORDER = { dim: 0, normal: 1, newest: 2, selected: 3 } as const;

export default function SkyrimMapInner({
  runs,
  previewRoute,
  highlightPlaceIds,
  onPlaceClick,
  focusPoints,
  mapStyle = DEFAULT_MAP_STYLE,
}: SkyrimMapProps) {
  const ordered = [...runs].sort((a, b) => DRAW_ORDER[a.emphasis] - DRAW_ORDER[b.emphasis]);
  return (
    <MapContainer
      crs={L.CRS.Simple}
      bounds={IMAGE_BOUNDS}
      maxBounds={IMAGE_BOUNDS}
      maxBoundsViscosity={1}
      minZoom={-4} // provisional floor so the first fit isn't clamped at 0; FitToContainer sets the real one
      zoomSnap={ZOOM_SNAP}
      zoomDelta={0.5}
      // Tiles appear at once, not fading in: neighbouring tiles overlap by 1 px (app/globals.css),
      // and two half-faded tiles show that strip brighter until both are opaque.
      fadeAnimation={false}
      attributionControl={false}
      className="h-full w-full"
    >
      {/* The map art in tiles (public/map or public/map-real): only what's on screen loads, at the zoom shown. */}
      <TileLayer
        key={mapStyle}
        url={MAP_STYLE_TILE_URL[mapStyle]}
        tileSize={MAP_TILES.tileSize}
        minNativeZoom={MAP_TILES.minNativeZoom}
        maxNativeZoom={MAP_TILES.maxNativeZoom}
        minZoom={-10}
        maxZoom={10}
        bounds={IMAGE_BOUNDS}
        noWrap
        keepBuffer={4}
      />
      {ordered.map((r) => (
        <RunRoute key={r.id} lines={r.lines} color={r.color} emphasis={r.emphasis} />
      ))}
      {previewRoute && <RunRoute lines={[previewRoute.points]} color="#7a5410" emphasis="selected" dashed />}
      <PlaceIcons highlightPlaceIds={highlightPlaceIds} onPlaceClick={onPlaceClick} />
      {ordered.map((r) => (
        <FightMarkers key={r.id} fights={r.fights} emphasis={r.emphasis} />
      ))}
      <FitToContainer />
      <FocusOn points={focusPoints ?? null} />
    </MapContainer>
  );
}

/**
 * The whole province fits the container (letterboxed on the dark background, never cropped);
 * zoom in up to 2 levels past that. On a resize the zoom limits follow the new size, and the
 * view re-fits only if it is still the fitted one, so a view the person zoomed or that flew to a
 * run is left alone.
 */
function FitToContainer() {
  const map = useMap();
  useEffect(() => {
    let fittedZoom: number | null = null;
    const fit = () => {
      map.invalidateSize();
      const { x, y } = map.getSize();
      const z = containZoom(x, y);
      if (z === null) return; // not laid out yet; the observer fires again once it is
      const untouched = fittedZoom === null || map.getZoom() === fittedZoom;
      map.setMinZoom(z);
      map.setMaxZoom(z + 2);
      if (untouched) {
        map.fitBounds(IMAGE_BOUNDS);
        fittedZoom = map.getZoom();
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(map.getContainer());
    return () => ro.disconnect();
  }, [map]);
  return null;
}

function FocusOn({ points }: { points: [number, number][] | null }) {
  const map = useMap();
  useEffect(() => {
    if (!points || points.length < 2) return;
    const bounds = L.latLngBounds(points.map(([x, y]) => pixelToLatLng(x, y)));
    map.flyToBounds(bounds, { padding: [60, 60], duration: 0.6 });
  }, [map, points]);
  return null;
}
