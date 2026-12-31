import { describe, expect, it } from "vitest";
import { idealBand, tempWords, thermoReading,
         THERMO_MOVE_PX, THERMO_PRESS_MS } from "./thermoread.js";

// main.ts and menubar.ts wire the DOM at import time, so they cannot
// be loaded under vitest; the wiring guards read their source instead
// (the tanksurfaces.test.ts pattern). Bare T and a long press on the
// strip must both read it out loud through the one live region, and
// the Shortcuts window must list the key.
const main = import.meta.glob<string>("./main.ts", {
  query: "?raw", import: "default", eager: true,
})["./main.ts"]!;
const menubar = import.meta.glob<string>("./menubar.ts", {
  query: "?raw", import: "default", eager: true,
})["./menubar.ts"]!;

describe("idealBand", () => {
  it("intersects the living fish's ideal ranges", () => {
    expect(idealBand([
      { min: 22, max: 28 }, { min: 24, max: 26 }, { min: 20, max: 30 },
    ])).toEqual({ kind: "shared", min: 24, max: 26 });
  });

  it("ignores dead fish", () => {
    expect(idealBand([
      { dead: true, min: 10, max: 12 }, { min: 22, max: 28 },
    ])).toEqual({ kind: "shared", min: 22, max: 28 });
  });

  it("is no-fish when nobody lives", () => {
    expect(idealBand([])).toEqual({ kind: "no-fish" });
    expect(idealBand([{ dead: "old age", min: 22, max: 28 }]))
      .toEqual({ kind: "no-fish" });
  });

  it("is disjoint when the ranges do not overlap", () => {
    expect(idealBand([{ min: 22, max: 24 }, { min: 26, max: 28 }]))
      .toEqual({ kind: "disjoint" });
  });

  it("keeps a single point band", () => {
    expect(idealBand([{ min: 25, max: 25 }]))
      .toEqual({ kind: "shared", min: 25, max: 25 });
  });
});

describe("tempWords", () => {
  it("drops the decimal on whole degrees", () => {
    expect(tempWords(22)).toBe("22");
    expect(tempWords(22.5)).toBe("22.5");
  });
});

describe("thermoReading", () => {
  it("reads the water, the heater and the ideal range in words", () => {
    expect(thermoReading(24.5, 26, { kind: "shared", min: 22, max: 28 }))
      .toBe("Water 24.5 °C, heater set to 26.0 °C. " +
            "Ideal for your fish: 22 to 28 °C.");
  });

  it("omits the heater once the water has reached it", () => {
    expect(thermoReading(26, 26, { kind: "shared", min: 22, max: 28 }))
      .toBe("Water 26.0 °C. Ideal for your fish: 22 to 28 °C.");
  });

  it("says when no fish live in the tank", () => {
    expect(thermoReading(24.5, 26, { kind: "no-fish" }))
      .toBe("Water 24.5 °C, heater set to 26.0 °C. " +
            "No fish live in the tank.");
  });

  it("says when no single range suits every fish", () => {
    expect(thermoReading(24.5, 26, { kind: "disjoint" }))
      .toBe("Water 24.5 °C, heater set to 26.0 °C. " +
            "No single ideal range suits all your fish.");
  });

  it("reads an unknown water temperature", () => {
    expect(thermoReading(NaN, 26, { kind: "no-fish" }))
      .toBe("Water temperature unknown. No fish live in the tank.");
  });
});

describe("the long-press constants", () => {
  it("asks for half a second within a finger's width", () => {
    expect(THERMO_PRESS_MS).toBe(500);
    expect(THERMO_MOVE_PX).toBe(10);
  });
});

describe("the wiring in main.ts", () => {
  it("reads the strip on bare T, after the other bare keys", () => {
    const at = main.indexOf('bare && k === "t"');
    expect(at).toBeGreaterThanOrEqual(0);
    expect(main.indexOf('bare && k === "s"')).toBeLessThan(at);
    expect(main.slice(at, at + 120)).toMatch(/readThermometer\(\)/);
  });

  it("speaks the reading through the one live region", () => {
    const at = main.indexOf("function readThermometer");
    expect(at).toBeGreaterThanOrEqual(0);
    expect(main.slice(at, at + 900)).toMatch(/say\(/);
  });

  it("says how to switch the strip on when it is off", () => {
    const at = main.indexOf("function readThermometer");
    expect(main.slice(at, at + 900)).toMatch(/thermometer strip is off/i);
  });

  it("defers a touch press on the strip so a long press can read it", () => {
    const at = main.indexOf("function onTankDown");
    const body = main.slice(at, at + 2600);
    expect(body).toMatch(/pointerType === "touch"/);
    expect(body).toMatch(/overThermometer\(p\)/);
    expect(body).toMatch(/startThermoPress\(e, p\)/);
  });

  it("shares the feed-or-knock action with the deferred tap", () => {
    expect(main).toMatch(/function tankPressAction\(/);
    const at = main.indexOf('window.addEventListener("pointerup"');
    // The strip's own pointerup listener (not the arrange drag's).
    const strip = main.slice(at, main.indexOf("pointercancel", at));
    expect(strip).toMatch(/tankPressAction\(/);
  });
});

describe("the Shortcuts window", () => {
  it("lists the T key", () => {
    expect(menubar).toMatch(/\["T",\s*"[^"]*[Tt]hermometer/);
  });
});
