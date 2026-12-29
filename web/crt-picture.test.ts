import { describe, expect, it } from "vitest";
import { pictureSource } from "./crt.js";

// The capture contract for Take a Picture: the tube picture is an
// opt-in that only applies while the tube really runs. A kept "on"
// must never change what a tank saves while the CRT is off or dead —
// the clean 2D capture stays the default and the fallback, so a saved
// tank's souvenirs never depend on a setting they cannot honor.
describe("pictureSource", () => {
  it("stays clean by default, even with the tube running", () => {
    expect(pictureSource(false, true, true)).toBe("clean");
    expect(pictureSource(false, false, true)).toBe("clean");
  });
  it("reads through the tube when asked and the tube runs", () => {
    expect(pictureSource(true, true, true)).toBe("tube");
  });
  it("falls back to clean when the tube is off, the setting kept", () => {
    expect(pictureSource(true, false, true)).toBe("clean");
  });
  it("falls back to clean when the tube is dead", () => {
    expect(pictureSource(true, true, false)).toBe("clean");
    expect(pictureSource(true, false, false)).toBe("clean");
  });
});
