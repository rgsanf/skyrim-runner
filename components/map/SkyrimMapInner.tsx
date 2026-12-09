"use client";

import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import { AttributionControl, MapContainer, TileLayer, useMap } from "react-leaflet";
import { BASE_MAPS, gameViewOf, projectLines, tilesFor, viewOn, type BaseMap, type GameView } from "@/lib/base-map";
import { containZoom, coverZoom } from "@/lib/coords";
import { DEFAULT_MAP_STYLE, DEFAULT_REALISTIC_LIGHT } from "@/lib/map-style";
import { FightMarkers } from "./FightMarkers";
import { PlaceIcons } from "./PlaceIcons";
import { RunRoute } from "./RunRoute";
import type { MapFocus, SkyrimMapProps } from "./types";

const DRAW_ORDER = { dim: 0, normal: 1, newest: 2, selected: 3 } as const;

function crsFor(base: BaseMap): L.CRS {
  return L.extend({}, L.CRS.Simple, { transformation: new L.Transformation(...base.transformation) });
}

export default function SkyrimMapInner({
  runs,
  previewRoute,
  highlightPlaceIds,
  onPlaceClick,
  focus,
  mapStyle = DEFAULT_MAP_STYLE,
  realisticLight = DEFAULT_REALISTIC_LIGHT,
}: SkyrimMapProps) {
  const base = BASE_MAPS[mapStyle];
  // Day and night share the realistic map's frame: a change of light swaps only the tile layer.
  const tiles = tilesFor(base, realisticLight);
  const crs = useMemo(() => crsFor(base), [base]);
  // Kept across a switch of map style, which builds a new Leaflet map: the view to carry over, and
  // the focus already flown to, so the new map doesn't fly to it again.
  const carriedRef = useRef<GameView | null>(null);
  const flownToRef = useRef<MapFocus | null>(null);

  const drawn = useMemo(
    () =>
      [...runs]
        .sort((a, b) => DRAW_ORDER[a.emphasis] - DRAW_ORDER[b.emphasis])
        .map((r) => ({ run: r, positions: projectLines(base, r.lines, r.gameLines) })),
    [runs, base],
  );
  const preview = useMemo(
    () =>
      previewRoute
        ? projectLines(base, [previewRoute.points], previewRoute.gamePoints && [previewRoute.gamePoints])
        : null,
    [previewRoute, base],
  );

  return (
    <MapContainer
      key={base.id} // a CRS is fixed for a map's life, so each map style gets its own
      crs={crs}
      bounds={base.bounds}
      maxBounds={base.bounds}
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
        bounds={base.bounds}
        noWrap
        keepBuffer={4}
        className={`tiles-${tiles.tileSize}`} // sizes its tiles' 1 px overlap (app/globals.css)
        attribution={tiles.attribution}
      />
      {tiles.attribution && <AttributionControl position="bottomright" prefix={false} />}
      {drawn.map(({ run, positions }) => (
        <RunRoute key={run.id} positions={positions} color={run.color} emphasis={run.emphasis} />
      ))}
      {preview && <RunRoute positions={preview} color="#7a5410" emphasis="selected" dashed />}
      <PlaceIcons base={base} highlightPlaceIds={highlightPlaceIds} onPlaceClick={onPlaceClick} />
      {drawn.map(({ run }) => (
        <FightMarkers key={run.id} base={base} fights={run.fights} emphasis={run.emphasis} />
      ))}
      <FitToContainer base={base} carriedRef={carriedRef} />
      <FocusOn base={base} focus={focus ?? null} flownToRef={flownToRef} />
      <RememberView base={base} carriedRef={carriedRef} />
    </MapContainer>
  );
}

/**
 * The map first fills the container, its full width and height (centred, cropped to it rather
 * than letterboxed); zoom out as far as shows the whole map (letterboxed on the dark background),
 * in as far as the map style allows. On a resize the zoom limits follow the new size, and the view
 * re-fits only if it is still the fitted one, so a view the person zoomed or that flew to a run is
 * left alone. A view carried over from the other map style is shown instead of the first fit.
 */
function FitToContainer({ base, carriedRef }: { base: BaseMap; carriedRef: RefObject<GameView | null> }) {
  const map = useMap();
  useEffect(() => {
    let fittedZoom: number | null = null;
    let pending = carriedRef.current;
    const fit = () => {
      map.invalidateSize();
      const { x, y } = map.getSize();
      const z = containZoom(x, y, base.size);
      const cover = coverZoom(x, y, base.size);
      if (z === null || cover === null) return; // not laid out yet; the observer fires again once it is
      const untouched = fittedZoom === null || map.getZoom() === fittedZoom;
      const maxZoom = base.maxZoom(z);
      map.setMinZoom(z);
      map.setMaxZoom(maxZoom);
      if (pending) {
        const v = viewOn(base, pending);
        pending = null;
        map.setView(v.center, Math.min(maxZoom, Math.max(z, v.zoom)), { animate: false });
        fittedZoom = NaN; // a carried view counts as one the person chose
      } else if (untouched) {
        map.setView(L.latLngBounds(base.bounds).getCenter(), Math.min(maxZoom, cover), { animate: false });
        fittedZoom = map.getZoom();
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(map.getContainer());
    return () => ro.disconnect();
  }, [map, base, carriedRef]);
  return null;
}

/**
 * Notes the view, in game units, whenever it settles, for the other map style to open on; while
 * the whole map is in view (zoomed all the way out) there is nothing to carry, and it fits instead.
 */
function RememberView({ base, carriedRef }: { base: BaseMap; carriedRef: RefObject<GameView | null> }) {
  const map = useMap();
  useEffect(() => {
    const note = () => {
      const { lat, lng } = map.getCenter();
      const zoom = map.getZoom();
      carriedRef.current = zoom > map.getMinZoom() + 1e-9 ? gameViewOf(base, [lat, lng], zoom) : null;
    };
    map.on("moveend", note);
    return () => {
      map.off("moveend", note);
    };
  }, [map, base, carriedRef]);
  return null;
}

/** Flies to a new focus; one already flown to (before a switch of map style) is left alone. */
function FocusOn({ base, focus, flownToRef }: { base: BaseMap; focus: MapFocus | null; flownToRef: RefObject<MapFocus | null> }) {
  const map = useMap();
  useEffect(() => {
    if (focus === flownToRef.current) return;
    flownToRef.current = focus;
    if (!focus) return;
    const [points] = projectLines(base, [focus.px], focus.game && [focus.game]);
    if (points.length < 2) return;
    map.flyToBounds(L.latLngBounds(points), { padding: [60, 60], duration: 0.6 });
  }, [map, base, focus, flownToRef]);
  return null;
}
