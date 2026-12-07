import { describe, expect, it } from "vitest";
import { applyKey, attemptOnPause, isTextEntry, MIN_PASSPHRASE_LENGTH } from "./passphrase-keys";

const type = (text: string, start = "") => {
  let buffer = start;
  for (const key of text) buffer = applyKey(buffer, { key }).buffer;
  return buffer;
};
const PASS = "frost troll thirteen"; // 20 chars

describe("applyKey", () => {
  it("collects typed characters without sending anything", () => {
    let buffer = "";
    for (const key of PASS) {
      const r = applyKey(buffer, { key });
      expect(r.attempt).toBeNull();
      buffer = r.buffer;
    }
    expect(buffer).toBe(PASS);
  });

  it("sends what was typed on Enter and starts over", () => {
    expect(applyKey(type(PASS), { key: "Enter" })).toEqual({ buffer: "", attempt: PASS });
  });

  it("doesn't send anything shorter than a valid passphrase", () => {
    expect(MIN_PASSPHRASE_LENGTH).toBe(12);
    expect(applyKey(type("short one"), { key: "Enter" })).toEqual({ buffer: "", attempt: null });
  });

  it("handles Backspace and Escape", () => {
    expect(applyKey(type("frost"), { key: "Backspace" }).buffer).toBe("fros");
    expect(applyKey(type("frost"), { key: "Escape" }).buffer).toBe("");
  });

  it("ignores shortcuts and non-character keys", () => {
    for (const k of [{ key: "c", ctrlKey: true }, { key: "v", metaKey: true }, { key: "f", altKey: true }, { key: "Shift" }, { key: "ArrowLeft" }, { key: "Tab" }]) {
      expect(applyKey("frost", k)).toEqual({ buffer: "frost", attempt: null });
    }
  });

  it("accepts AltGr characters (Ctrl+Alt on international layouts)", () => {
    expect(applyKey("frost", { key: "@", ctrlKey: true, altKey: true }).buffer).toBe("frost@");
  });
});

describe("attemptOnPause", () => {
  it("sends the typed text when typing stops, if it's long enough", () => {
    expect(attemptOnPause(PASS)).toBe(PASS);
    expect(attemptOnPause("short one")).toBeNull();
  });
});

describe("isTextEntry", () => {
  it("is true for fields the person is typing into, so their keys are left alone", () => {
    expect(isTextEntry({ tagName: "INPUT" })).toBe(true);
    expect(isTextEntry({ tagName: "TEXTAREA" })).toBe(true);
    expect(isTextEntry({ tagName: "SELECT" })).toBe(true);
    expect(isTextEntry({ tagName: "DIV", isContentEditable: true })).toBe(true);
  });

  it("is false for the page itself and buttons", () => {
    expect(isTextEntry({ tagName: "BODY" })).toBe(false);
    expect(isTextEntry({ tagName: "BUTTON" })).toBe(false);
    expect(isTextEntry(null)).toBe(false);
  });
});
