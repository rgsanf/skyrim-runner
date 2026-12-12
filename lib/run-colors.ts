// Route colors: dark and saturated so they read on the parchment map (each also gets a light halo).
export const RUN_COLORS = [
  "#9b1c1c", // blood red
  "#1f4e9c", // Solitude blue
  "#1d6b3a", // Falkreath pine
  "#5b2a86", // College purple
  "#b5530f", // ember orange
  "#0f6e6e", // deep teal
  "#8e1b5c", // nightshade
  "#3b2412", // dark leather
  "#a07a00", // old gold
  "#2f5d8a", // steel blue
];

export function colorForIndex(i: number): string {
  return RUN_COLORS[((i % RUN_COLORS.length) + RUN_COLORS.length) % RUN_COLORS.length];
}

/**
 * The color for a new run: the one after the newest run's in the palette, so the colors go round in
 * turn. Counting the runs instead repeats a color still in use once a run has been deleted. A color
 * picked by hand from outside the palette is passed over for the newest run that has a palette one.
 */
export function nextRunColor(runs: readonly { color: string; createdAt: string }[]): string {
  const newestFirst = [...runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const run of newestFirst) {
    const i = RUN_COLORS.findIndex((c) => c.toLowerCase() === run.color.toLowerCase());
    if (i >= 0) return colorForIndex(i + 1);
  }
  return RUN_COLORS[0];
}
