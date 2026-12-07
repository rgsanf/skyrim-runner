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
