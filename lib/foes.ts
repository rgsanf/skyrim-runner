import type { Foe } from "./tracked-types";

/** Last words that read the same in the plural (Skyrim's peoples and a few animals). */
const SAME_IN_PLURAL = new Set(["draugr", "dremora", "dwemer", "falmer", "forsworn", "thalmor", "deer", "elk", "sheep"]);
/** Last words ending in -f whose plural is -ves. */
const F_TO_VES = new Set(["wolf", "werewolf", "elf", "dwarf", "thief"]);

function pluralWord(w: string): string {
  const lower = w.toLowerCase();
  if (SAME_IN_PLURAL.has(lower)) return w;
  if (F_TO_VES.has(lower)) return `${w.slice(0, -1)}ves`;
  if (/(s|x|z|ch|sh)$/i.test(w)) return `${w}es`;
  if (/[^aeiou]y$/i.test(w)) return `${w.slice(0, -1)}ies`;
  return `${w}s`;
}

/** "Wolf" × 2 → "Wolves", "Frost Troll" × 2 → "Frost Trolls"; a count of 1 keeps the name as is. */
export function pluralize(name: string, n: number): string {
  if (n === 1) return name;
  const i = name.lastIndexOf(" ");
  return name.slice(0, i + 1) + pluralWord(name.slice(i + 1));
}

const byCountThenName = (a: Foe, b: Foe) => b.n - a.n || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** Sorted copy: most first, then by name. */
export const sortFoes = (foes: Foe[]): Foe[] => [...foes].sort(byCountThenName);

/** "2 Wolves · 1 Frost Troll · 1 unnamed", or null when no kill is named. */
export function foeText(foes: Foe[] | undefined, kills: number): string | null {
  if (!foes || foes.length === 0) return null;
  const parts = sortFoes(foes).map((f) => `${f.n} ${pluralize(f.name, f.n)}`);
  const unnamed = kills - foes.reduce((s, f) => s + f.n, 0);
  if (unnamed > 0) parts.push(`${unnamed} unnamed`);
  return parts.join(" · ");
}

/** A run's foes, added up over its fights by name. */
export function runFoes(fights: { foes?: Foe[]; kills: number }[]): { foes: Foe[]; kills: number } {
  const counts = new Map<string, number>();
  let kills = 0;
  for (const f of fights) {
    kills += f.kills;
    for (const foe of f.foes ?? []) counts.set(foe.name, (counts.get(foe.name) ?? 0) + foe.n);
  }
  return { foes: sortFoes([...counts].map(([name, n]) => ({ name, n }))), kills };
}
