import { describe, expect, it } from "vitest";
import { nextInfoFish } from "./infocycle.js";

// main.ts wires the DOM at import time, so it cannot be loaded under
// vitest; the wiring guards read its source instead (the
// tanksurfaces.test.ts pattern). Bare I must stay a bare key — Cmd-I
// is Import Add-ons — and a keyboard close must hand focus back.
const src = import.meta.glob<string>("./main.ts", {
  query: "?raw", import: "default", eager: true,
})["./main.ts"]!;

describe("nextInfoFish", () => {
  it("starts at the first fish when no card has shown one", () => {
    expect(nextInfoFish([11, 22, 33], null)).toBe(11);
  });

  it("walks to the next fish in tank order", () => {
    expect(nextInfoFish([11, 22, 33], 11)).toBe(22);
    expect(nextInfoFish([11, 22, 33], 22)).toBe(33);
  });

  it("wraps from the last fish back to the first", () => {
    expect(nextInfoFish([11, 22, 33], 33)).toBe(11);
  });

  it("starts over when the current fish left the tank", () => {
    expect(nextInfoFish([11, 22, 33], 99)).toBe(11);
  });

  it("handles a one-fish tank", () => {
    expect(nextInfoFish([7], null)).toBe(7);
    expect(nextInfoFish([7], 7)).toBe(7);
  });

  it("returns null in an empty tank", () => {
    expect(nextInfoFish([], null)).toBeNull();
    expect(nextInfoFish([], 7)).toBeNull();
  });
});

describe("the bare I wiring in main.ts", () => {
  it("opens the card from the bare key, after the Cmd-I branch", () => {
    // The Cmd-I/Ctrl-I import branch must come first: bare means no
    // modifiers, so the two can never both fire, but the order pins
    // which command owns the I key.
    const cmdI = src.indexOf('(e.metaKey || e.ctrlKey) && k === "i"');
    const bareI = src.indexOf('bare && k === "i"');
    expect(cmdI).toBeGreaterThanOrEqual(0);
    expect(bareI).toBeGreaterThan(cmdI);
    expect(src).toMatch(/bare && k === "i"\)\s*\{\s*[^}]*cycleInfo\(\)/);
  });

  it("walks from the open card's fish, not only the last key press", () => {
    expect(src).toMatch(
      /const current = infoCard \? infoCard\.fish\.id : infoKeyId;/);
  });

  it("says so when the tank holds no fish", () => {
    expect(src).toMatch(/id === null\)\s*\{\s*dropSay\(/);
  });

  it("focuses the card's title button so a screen reader reads it", () => {
    expect(src).toMatch(/openInfo\(f\);\s*infoCard\?\.name\.focus\(/);
  });
});

describe("focus after the card closes", () => {
  it("remembers what held focus when the card opened", () => {
    expect(src).toMatch(
      /closeInfo\(\);\s*\/\/ Remember what held focus[\s\S]*?infoOpener = document\.activeElement/);
  });

  it("hands focus back only when the card held it", () => {
    expect(src).toMatch(
      /const hadFocus = card\.root\.contains\(document\.activeElement\);/);
    expect(src).toMatch(
      /if \(hadFocus && infoOpener\?\.isConnected\)\s*infoOpener\.focus\(/);
  });
});
