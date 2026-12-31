import { describe, expect, it } from "vitest";
import { capSoundDrop, DROP_SOUNDS_MAX, importTankDecision }
  from "./dropcap.js";

// These test the pure functions directly. The DOM wiring (event
// listeners, alert display, file picker) is checked in the browser.

describe("importTankDecision", () => {
  it("opens the picker when the tab owns the tank", () => {
    expect(importTankDecision(true)).toBe("open-picker");
  });

  it("shows a view-only alert when the tab does not own the tank", () => {
    expect(importTankDecision(false)).toBe("view-only-alert");
  });
});

describe("capSoundDrop", () => {
  it("keeps every record when under the cap", () => {
    const records = [{ name: "a" }, { name: "b" }, { name: "c" }];
    const { kept, skipped } = capSoundDrop(records);
    expect(kept).toEqual(records);
    expect(skipped).toBe(0);
  });

  it("keeps every record when exactly at the cap", () => {
    const records = Array.from({ length: DROP_SOUNDS_MAX }, (_, i) => i);
    const { kept, skipped } = capSoundDrop(records);
    expect(kept).toHaveLength(DROP_SOUNDS_MAX);
    expect(skipped).toBe(0);
  });

  it("truncates and counts when over the cap", () => {
    const records = Array.from({ length: DROP_SOUNDS_MAX + 10 }, (_, i) => i);
    const { kept, skipped } = capSoundDrop(records);
    expect(kept).toHaveLength(DROP_SOUNDS_MAX);
    expect(skipped).toBe(10);
    expect(kept[0]).toBe(0);
    expect(kept[DROP_SOUNDS_MAX - 1]).toBe(DROP_SOUNDS_MAX - 1);
  });

  it("handles an empty list", () => {
    const { kept, skipped } = capSoundDrop([]);
    expect(kept).toEqual([]);
    expect(skipped).toBe(0);
  });

  it("handles a list far over the cap", () => {
    const records = Array.from({ length: 1000 }, (_, i) => i);
    const { kept, skipped } = capSoundDrop(records);
    expect(kept).toHaveLength(DROP_SOUNDS_MAX);
    expect(skipped).toBe(1000 - DROP_SOUNDS_MAX);
  });

  it("does not mutate the input array", () => {
    const records = Array.from({ length: DROP_SOUNDS_MAX + 5 }, (_, i) => i);
    const original = [...records];
    capSoundDrop(records);
    expect(records).toEqual(original);
  });

  it("the cap is 64, matching the tank's documented limit", () => {
    expect(DROP_SOUNDS_MAX).toBe(64);
  });
});
