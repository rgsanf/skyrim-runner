import { describe, expect, it } from "vitest";
import { distanceToLines, nextHover } from "./hover";

describe("distanceToLines", () => {
  it("is the distance to the nearest point of any line, between or at its points", () => {
    const lines: [number, number][][] = [
      [[0, 0], [10, 0]],
      [[0, 20], [10, 20], [10, 40]],
    ];
    expect(distanceToLines([5, 3], lines)).toBe(3);
    expect(distanceToLines([5, 18], lines)).toBe(2);
    expect(distanceToLines([13, 0], lines)).toBe(3); // past a line's end
    expect(distanceToLines([12, 30], lines)).toBe(2);
  });

  it("measures to a lone point, and is Infinity with no lines", () => {
    expect(distanceToLines([3, 4], [[[0, 0]]])).toBe(5);
    expect(distanceToLines([3, 4], [])).toBe(Infinity);
  });
});

describe("nextHover", () => {
  const on = (...ids: string[]) => (id: string) => ids.includes(id);

  it("keeps the run being followed where another's line lies on top of it", () => {
    expect(nextHover("a", "b", on("a", "b"))).toBe("a");
  });

  it("moves to the other run once the pointer is off the followed run's line", () => {
    expect(nextHover("a", "b", on("b"))).toBe("b");
  });

  it("takes the run under the pointer when none is hovered", () => {
    expect(nextHover(null, "b", on("b"))).toBe("b");
  });

  it("off every line, keeps the run while still on its line (a marker on it, say) and drops it once off", () => {
    expect(nextHover("a", null, on("a"))).toBe("a");
    expect(nextHover("a", null, on())).toBeNull();
    expect(nextHover(null, null, on())).toBeNull();
  });

  it("stays on a run whose own line is under the pointer", () => {
    expect(nextHover("a", "a", on())).toBe("a");
  });
});
