"use client";

import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AttributionControl, CircleMarker, MapContainer, TileLayer, Tooltip, useMap } from "react-leaflet";
import { useRunDetail } from "@/hooks/useRunDetail";
import { fromGame, linesFromGame, MAP_BOUNDS, MAP_SIZE, MAP_TRANSFORMATION, maxZoomFor, tilesFor, toGame } from "@/lib/base-map";
import { centerInside, containZoom, coverZoom } from "@/lib/coords";
import { DEFAULT_MAP_LIGHT } from "@/lib/map-light";
import { passTimesLabel } from "@/lib/page-view";
import { passesNear } from "@/lib/passes";
import { runClock } from "@/lib/run-clock";
import { HIT_WEIGHT } from "@/lib/route-style";
import { GAME_PATH_TOL, type TrackPoint } from "@/lib/tracked-types";
import { FightMarkers } from "./FightMarkers";
import { PlaceIcons } from "./PlaceIcons";
import { RunRoute } from "./RunRoute";
import type { MapFocus, SkyrimMapProps } from "./types";

const DRAW_ORDER = { dim: 0, normal: 1, newest: 2, selected: 3 } as const;

/** CRS.Simple laid out in game units: latLng [game y, game x] onto the satellite pixels (lib/base-map.ts). */
const CRS: L.CRS = L.extend({}, L.CRS.Simple, { transformation: new L.Transformation(...MAP_TRANSFORMATION) });

export default function SkyrimMapInner({
  runs,
  previewLine,
  highlightPlaceIds,
  onPlaceClick,
  onRunClick,
  focus,
  light = DEFAULT_MAP_LIGHT,
}: SkyrimMapProps) {
  // Day and night share the map's frame: a change of light swaps only the tile layer.
  const tiles = tilesFor(light);

  const drawn = useMemo(
    () =>
      [...runs]
        .sort((a, b) => DRAW_ORDER[a.emphasis] - DRAW_ORDER[b.emphasis])
        .map((r) => ({ run: r, positions: linesFromGame(r.lines), stopped: r.stoppedLines ? linesFromGame(r.stoppedLines) : undefined })),
    [runs],
  );
  const preview = useMemo(() => (previewLine ? linesFromGame([previewLine]) : null), [previewLine]);

  // The run whose line is under the pointer, and where. Stable handlers, so a move re-renders
  // only the hover dot, not every run's lines.
  const [hover, setHover] = useState<{ id: string; at: L.LatLng } | null>(null);
  const clickRef = useRef(onRunClick);
  useEffect(() => {
    clickRef.current = onRunClick;
  }, [onRunClick]);
  const onClick = useCallback((id: string) => clickRef.current?.(id), []);
  const onHover = useCallback((id: string, at: L.LatLng) => setHover({ id, at }), []);
  const onLeave = useCallback((id: string) => setHover((h) => (h?.id === id ? null : h)), []);
  const hoveredId = onRunClick ? (hover?.id ?? null) : null;
  const hoveredRun = runs.find((r) => r.id === hoveredId) ?? null;
  // A tracked run's recorded track says when it passed each spot; loaded on first hover, then kept.
  const { detail } = useRunDetail(hoveredRun?.tracked ? hoveredRun.id : null);

  return (
    <MapContainer
      crs={CRS}
      bounds={MAP_BOUNDS}
      maxBounds={MAP_BOUNDS}
      maxBoundsViscosity={1}
      minZoom={-10} // provisional floor so the first fit isn't clamped at 0; FitToContainer sets the real one
      zoomSnap={0} // any zoom, so the first view fills the container exactly and zooming out ends at the whole map
      zoomDelta={0.5}
      // Tiles appear at once, not fading in: neighbouring tiles overlap by 1 px (app/globals.css),
      // and two half-faded tiles show that strip brighter until both are opaque.
      fadeAnimation={false}
      attributionControl={false}
      className="h-full w-full"
    >
      {/* The map art in tiles: only what's on screen loads, at the zoom shown. */}
      <TileLayer
        // A new layer for new tiles, not setUrl: Leaflet 1.9's redraw takes the map's zoom as the
        // tile zoom without rounding it, so at a fractional zoom it would ask for tiles at a zoom
        // like -5.75, which don't exist, until the next zoom.
        key={tiles.url}
        url={tiles.url}
        tileSize={tiles.tileSize}
        minNativeZoom={tiles.minNativeZoom}
        maxNativeZoom={tiles.maxNativeZoom}
        minZoom={-10}
        maxZoom={10}
        bounds={MAP_BOUNDS}
        noWrap
        keepBuffer={4}
        className={`tiles-${tiles.tileSize}`} // sizes its tiles' 1 px overlap (app/globals.css)
        attribution={tiles.attribution}
      />
      <AttributionControl position="bottomright" prefix={false} />
      {drawn.map(({ run, positions, stopped }) => (
        <RunRoute
          key={run.id}
          id={run.id}
          positions={positions}
          stopped={stopped}
          color={run.color}
          emphasis={run.emphasis}
          hovered={run.id === hoveredId}
          onClick={onRunClick ? onClick : undefined}
          onHover={onHover}
          onLeave={onLeave}
        />
      ))}
      {preview && <RunRoute positions={preview} color="#7a5410" emphasis="selected" dashed />}
      <PlaceIcons highlightPlaceIds={highlightPlaceIds} onPlaceClick={onPlaceClick} />
      {drawn.map(({ run }) => (
        <FightMarkers key={run.id} fights={run.fights} emphasis={run.emphasis} hovered={run.id === hoveredId} />
      ))}
      {hover && hoveredRun && detail && (
        <HoverDot track={detail.track} pauses={hoveredRun.pauses ?? []} at={hover.at} color={hoveredRun.color} />
      )}
      <FitToContainer />
      <FocusOn focus={focus ?? null} />
    </MapContainer>
  );
}

/**
 * The map first fills the container, its full width and height (centred, cropped to it rather
 * than letterboxed); zoom out as far as shows the whole map (letterboxed on the dark background),
 * in one step past full resolution. On a resize the zoom limits follow the new size, and the view
 * re-fits only if it is still the fitted one, so a view the person zoomed or that flew to a run is
 * left alone.
 */
function FitToContainer() {
  const map = useMap();
  useEffect(() => {
    let fittedZoom: number | null = null;
    const fit = () => {
      map.invalidateSize();
      const { x, y } = map.getSize();
      const z = containZoom(x, y, MAP_SIZE);
      const cover = coverZoom(x, y, MAP_SIZE);
      if (z === null || cover === null) return; // not laid out yet; the observer fires again once it is
      const untouched = fittedZoom === null || map.getZoom() === fittedZoom;
      const maxZoom = maxZoomFor(z);
      map.setMinZoom(z);
      map.setMaxZoom(maxZoom);
      if (untouched) {
        map.setView(L.latLngBounds(MAP_BOUNDS).getCenter(), Math.min(maxZoom, cover), { animate: false });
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

/**
 * A dot in the run's color on its path where the pointer is, saying when the run passed there on
 * its run clock (as the fight list does): each time, where the path went by more than once.
 */
function HoverDot({ track, pauses, at, color }: { track: TrackPoint[][]; pauses: [number, number][]; at: L.LatLng; color: string }) {
  const map = useMap();
  const zoom = map.getZoom();
  const passes = useMemo(() => {
    // Game units per screen px at this zoom; the pointer is within half the hit strip of the drawn
    // line, which strays up to GAME_PATH_TOL from the recorded track.
    const perPx = 1000 / map.project(fromGame(0, 0), zoom).distanceTo(map.project(fromGame(1000, 0), zoom));
    return passesNear(track, toGame(at.lat, at.lng), (HIT_WEIGHT / 2 + 2) * perPx + GAME_PATH_TOL);
  }, [map, zoom, track, at]);
  if (passes.length === 0) return null;
  const nearest = passes.reduce((a, b) => (b.d < a.d ? b : a));
  return (
    <CircleMarker
      center={fromGame(nearest.at[0], nearest.at[1])}
      radius={5}
      interactive={false}
      pathOptions={{ color: "#f3e6c4", weight: 2, opacity: 1, fillColor: color, fillOpacity: 1 }}
    >
      <Tooltip permanent direction="top" offset={[0, -8]}>
        {passTimesLabel(passes.map((p) => runClock(p.t, pauses)))}
      </Tooltip>
    </CircleMarker>
  );
}

const FOCUS_PADDING = 60; // px kept clear around a focused run

/**
 * Flies to each new focus: framed with FOCUS_PADDING on every side, centered on it as far as the
 * map's edge allows. The view it ends on is worked out before the flight, as flyTo ignores maxBounds:
 * flying to the run's own center, near an edge, went past the map's edge and then panned back.
 */
function FocusOn({ focus }: { focus: MapFocus | null }) {
  const map = useMap();
  useEffect(() => {
    if (!focus || focus.length < 2) return;
    const run = L.latLngBounds(focus.map(([x, y]) => fromGame(x, y)));
    const zoom = map.getBoundsZoom(run, false, L.point(2 * FOCUS_PADDING, 2 * FOCUS_PADDING));
    const mid = map.project(run.getSouthWest(), zoom).add(map.project(run.getNorthEast(), zoom)).divideBy(2);
    const edges = L.bounds(map.project(MAP_BOUNDS[0], zoom), map.project(MAP_BOUNDS[1], zoom));
    const view = map.getSize();
    const center = L.point(
      centerInside(mid.x, view.x, edges.min!.x, edges.max!.x),
      centerInside(mid.y, view.y, edges.min!.y, edges.max!.y),
    );
    map.flyTo(map.unproject(center, zoom), zoom, { duration: 0.6 });
  }, [map, focus]);
  return null;
}
