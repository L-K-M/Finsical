import { describe, expect, it } from "vitest";
import { MACHINES } from "./machines.js";

// Ideas.txt #15: no test proves every machine name fits the list.
// The Preferences machine list is 190px wide at the designed layout
// (#pfmachines) and 140px at the narrow layout (#524's media query).
// Rows have 4px left padding (app.css: #pfmachines .osm-row).
// The system font at 12px averages ~6.5px/char for these mixed-case
// names; the widest glyphs (m, w) run ~11px. Use a conservative
// per-char estimate that over-estimates wide names.
const DESIGNED_W = 190;
const NARROW_W = 140;
const PAD_L = 4;
const PAD_R = 4;
// Conservative: 7px/char average for the system bitmap font at 12px.
// "iMac G3 (Flower Power II)" (25 chars) = 175px — fits designed,
// overflows narrow. That is the regression this test catches.
const PX_PER_CHAR = 7;

function fits(name: string, listW: number): boolean {
  return name.length * PX_PER_CHAR <= listW - PAD_L - PAD_R;
}

describe("machine names fit the Preferences list", () => {
  it("every name fits the designed 190px list", () => {
    for (const m of MACHINES) {
      expect(fits(m.name, DESIGNED_W),
        `"${m.name}" (${m.name.length} chars) overflows ${DESIGNED_W}px`)
        .toBe(true);
    }
  });

  it("names that overflow the narrow 140px list are known", () => {
    // Documented: these names truncate at the narrow layout. The list
    // ellipsizes (app.css: text-overflow: ellipsis), so this is a
    // known cosmetic tradeoff, not a bug — but it must not grow
    // silently. Update this list when adding a machine.
    const overflowing = MACHINES
      .filter((m) => !fits(m.name, NARROW_W))
      .map((m) => m.name);
    expect(overflowing.sort()).toEqual([
      "20th Anniversary Mac",
      "iMac G3 (Flower Power)",
      "iMac G3 (Flower Power II)",
      "iMac G3 (Strawberry)",
      "iMac G3 (Strawberry II)",
      "Performa 5200 (Black)",
    ].sort());
  });
});
