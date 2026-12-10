type Size = [number, number];

/**
 * The zoom at which a view of `size` (its width and height on screen at zoom 0) just fits a
 * container of this size, touching two of its sides, zoom z drawing it 2^z times as large, or null
 * before the container is laid out. The map's zoom isn't snapped to steps (zoomSnap 0), so this is
 * exact. Computed here rather than with Leaflet's getBoundsZoom, which clamps to the map's current
 * minZoom (0 by default) and so can never return the negative zoom the map needs on a normal screen.
 */
export function containZoom(width: number, height: number, size: Size): number | null {
  if (width <= 0 || height <= 0) return null;
  return Math.log2(Math.min(width / size[0], height / size[1]));
}

/**
 * The zoom at which a view of `size` just fills a container of this size both ways (its full width
 * and height, the view cropped to it rather than letterboxed), or null before the container is
 * laid out.
 */
export function coverZoom(width: number, height: number, size: Size): number | null {
  if (width <= 0 || height <= 0) return null;
  return Math.log2(Math.max(width / size[0], height / size[1]));
}
