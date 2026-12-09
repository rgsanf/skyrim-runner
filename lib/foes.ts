import type { Foe } from "./tracked-types";

/** Last words that read the same in the plural (Skyrim's peoples and creatures, and a few animals). */
const SAME_IN_PLURAL = new Set([
  "draugr", "dremora", "dwemer", "falmer", "forsworn", "khajiit", "thalmor",
  "chaurus", "netch", "spawn", "fish", "slaughterfish", "deer", "elk", "sheep",
]);
/** Last words ending in -f whose plural is -ves. */
const F_TO_VES = new Set(["wolf", "werewolf", "elf", "dwarf", "thief"]);
/** Last words ending in -man that take a plain -s. */
const MAN_TAKES_S = new Set(["shaman", "talisman", "human"]);
/** Last words ending in a hard -ch that take a plain -s. */
const CH_TAKES_S = new Set(["atronach", "stomach"]);

function pluralWord(w: string): string {
  const lower = w.toLowerCase();
  if (SAME_IN_PLURAL.has(lower)) return w;
  if (F_TO_VES.has(lower)) return `${w.slice(0, -1)}ves`;
  if (lower.endsWith("man") && !MAN_TAKES_S.has(lower)) return `${w.slice(0, -2)}en`;
  if (CH_TAKES_S.has(lower)) return `${w}s`;
  if (/(s|x|z|ch|sh)$/i.test(w)) return `${w}es`;
  if (/[^aeiou]y$/i.test(w)) return `${w.slice(0, -1)}ies`;
  return `${w}s`;
}

/**
 * "Wolf" × 2 → "Wolves", "Frost Troll" × 2 → "Frost Trolls", "Vigilant of Stendarr" × 2 →
 * "Vigilants of Stendarr" (the word before "of" takes the plural); a count of 1 keeps the name.
 */
export function pluralize(name: string, n: number): string {
  if (n === 1) return name;
  const of = name.indexOf(" of ");
  const head = of < 0 ? name : name.slice(0, of);
  const tail = of < 0 ? "" : name.slice(of);
  const i = head.lastIndexOf(" ");
  return head.slice(0, i + 1) + pluralWord(head.slice(i + 1)) + tail;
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
