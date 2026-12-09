import { describe, expect, it } from "vitest";
import { foeText, pluralize, runFoes } from "./foes";

describe("pluralize", () => {
  it.each([
    ["Wolf", 2, "Wolves"],
    ["Ice Wolf", 3, "Ice Wolves"],
    ["Werewolf", 2, "Werewolves"],
    ["Frost Troll", 2, "Frost Trolls"],
    ["Hagraven Witch", 2, "Hagraven Witches"],
    ["Fox", 2, "Foxes"],
    ["Draugr", 4, "Draugr"],
    ["Forsworn", 2, "Forsworn"],
    ["Bandit Chief", 2, "Bandit Chiefs"],
    ["Fury", 2, "Furies"],
    ["Wolf", 1, "Wolf"],
    ["Bandit Highwayman", 2, "Bandit Highwaymen"],
    ["Falmer Shaman", 2, "Falmer Shamans"],
    ["Slaughterfish", 3, "Slaughterfish"],
    ["Chaurus", 2, "Chaurus"],
    ["Chaurus Reaper", 2, "Chaurus Reapers"],
    ["Bull Netch", 2, "Bull Netch"],
    ["Khajiit", 2, "Khajiit"],
    ["Ash Spawn", 2, "Ash Spawn"],
    ["Flame Atronach", 2, "Flame Atronachs"],
    ["Vigilant of Stendarr", 2, "Vigilants of Stendarr"],
  ])("%s × %i → %s", (name, n, want) => {
    expect(pluralize(name, n)).toBe(want);
  });
});

describe("foeText", () => {
  it("lists named foes, most first, then the unnamed rest", () => {
    expect(foeText([{ name: "Wolf", n: 2 }, { name: "Frost Troll", n: 1 }], 4)).toBe("2 Wolves · 1 Frost Troll · 1 unnamed");
  });
  it("has no unnamed part when every kill is named", () => {
    expect(foeText([{ name: "Frost Troll", n: 1 }, { name: "Wolf", n: 2 }], 3)).toBe("2 Wolves · 1 Frost Troll");
  });
  it("is null when nothing is named", () => {
    expect(foeText(undefined, 3)).toBeNull();
    expect(foeText([], 2)).toBeNull();
  });
});

describe("runFoes", () => {
  it("adds up foes across fights by name, most first, then by name", () => {
    const fights = [
      { kills: 3, foes: [{ name: "Wolf", n: 2 }, { name: "Bandit", n: 1 }] },
      { kills: 1 },
      { kills: 2, foes: [{ name: "Wolf", n: 1 }, { name: "Bear", n: 1 }] },
    ];
    expect(runFoes(fights)).toEqual({
      foes: [{ name: "Wolf", n: 3 }, { name: "Bandit", n: 1 }, { name: "Bear", n: 1 }],
      kills: 6,
    });
  });
});
