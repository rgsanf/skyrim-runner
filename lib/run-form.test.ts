import { describe, expect, it } from "vitest";
import { fieldsFromRun, formToInput, localIsoDate, type RunFormFields } from "./run-form";
import type { Run } from "./types";

const blank: RunFormFields = {
  date: "2026-12-04",
  time: "48:10",
  distance: "5.2",
  incline: "",
  calories: "",
  notes: "  ",
  color: null,
  unit: "mi",
};
const stops = ["whiterun", "riverwood"];

describe("localIsoDate", () => {
  it("formats the local calendar day", () => {
    expect(localIsoDate(new Date(2026, 0, 3, 23, 30))).toBe("2026-01-03");
  });
});

describe("fieldsFromRun", () => {
  it("starts a new run on today's date with everything else empty", () => {
    expect(fieldsFromRun(undefined, new Date(2026, 11, 5, 21, 0), "mi")).toEqual({
      date: "2026-12-05",
      time: "",
      distance: "",
      incline: "",
      calories: "",
      notes: "",
      color: null,
      unit: "mi",
    });
  });

  it("fills the fields from an existing run", () => {
    const run: Run = {
      id: "a",
      date: "2026-11-30",
      stops,
      durationSec: 2890,
      distanceMi: 5.2,
      inclinePct: 1.5,
      calories: 410,
      notes: "Windy",
      color: "#1f4e9c",
      createdAt: "2026-11-30T12:00:00.000Z",
    };
    expect(fieldsFromRun(run, new Date(2026, 11, 5), "mi")).toEqual({
      date: "2026-11-30",
      time: "48:10",
      distance: "5.2",
      incline: "1.5",
      calories: "410",
      notes: "Windy",
      color: "#1f4e9c",
      unit: "mi",
    });
  });

  it("has no heart rate field, even for an old run that stored one", () => {
    const old = { id: "a", date: "2026-11-30", stops, durationSec: 2890, distanceMi: 5.2, avgHr: 152, color: "#1f4e9c", createdAt: "2026-11-30T12:00:00.000Z" } as Run;
    expect(fieldsFromRun(old, new Date(2026, 11, 5), "mi")).not.toHaveProperty("avgHr");
  });
});

describe("formToInput", () => {
  it("turns filled fields into a run, leaving blank optional fields out", () => {
    expect(formToInput(blank, stops)).toEqual({
      ok: true,
      value: { date: "2026-12-04", stops, durationSec: 2890, distanceMi: 5.2 },
    });
  });

  it("includes optional numbers, notes and color when given", () => {
    const r = formToInput({ ...blank, incline: "2.5", calories: "410", notes: " Windy ", color: "#9b1c1c" }, stops);
    expect(r).toEqual({
      ok: true,
      value: {
        date: "2026-12-04",
        stops,
        durationSec: 2890,
        distanceMi: 5.2,
        inclinePct: 2.5,
        calories: 410,
        notes: "Windy",
        color: "#9b1c1c",
      },
    });
  });

  it("explains the time format when the time can't be read", () => {
    for (const time of ["abc", "", "5:75"]) {
      const r = formToInput({ ...blank, time }, stops);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.errors.durationSec).toBe("Use mm:ss or h:mm:ss");
    }
  });

  it("reports the same field errors the server would", () => {
    const r = formToInput({ ...blank, distance: "", calories: "lots" }, ["whiterun"]);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.distanceMi).toBe("Enter a distance between 0 and 100 miles");
      expect(r.errors.calories).toBe("Calories must be a whole number up to 10,000");
      expect(r.errors.stops).toBe("Pick at least two stops");
    }
  });
});

describe("the form in km", () => {
  const run: Run = {
    id: "a",
    date: "2026-11-30",
    stops,
    durationSec: 2890,
    distanceMi: 5.2,
    color: "#1f4e9c",
    createdAt: "2026-11-30T12:00:00.000Z",
  };

  it("shows a run's distance in km", () => {
    expect(fieldsFromRun(run, new Date(2026, 11, 5), "km").distance).toBe("8.37");
  });

  it("saves typed km as miles", () => {
    const v = formToInput({ ...blank, distance: "10", unit: "km" }, stops);
    expect(v.ok && v.value.distanceMi).toBeCloseTo(6.2137119, 6);
  });

  it("keeps a run's exact miles when its distance wasn't changed", () => {
    const f = fieldsFromRun(run, new Date(2026, 11, 5), "km");
    const v = formToInput(f, stops, run);
    expect(v.ok && v.value.distanceMi).toBe(5.2);
  });

  it("names the limit in km", () => {
    const v = formToInput({ ...blank, distance: "200", unit: "km" }, stops);
    expect(!v.ok && v.errors.distanceMi).toBe("Enter a distance between 0 and 160.9 km");
  });
});

describe("the form's unit", () => {
  it("reads the distance in the unit the form opened with, whatever the page shows by the time it's saved", () => {
    const f = fieldsFromRun(undefined, new Date(2026, 11, 5), "km");
    const v = formToInput({ ...f, time: "48:10", distance: "10" }, stops);
    expect(v.ok && v.value.distanceMi).toBeCloseTo(6.2137119, 6);
  });
});
