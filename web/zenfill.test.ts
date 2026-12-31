import { describe, expect, it } from "vitest";
import { zenFillScale } from "./zenfill.js";

// The zen desk fill: the tank alone, at the largest whole number of
// device pixels per tank pixel that fits the window, so the picture
// stays crisp on any display. Below 1x there is nothing to snap to,
// so the scale falls back to the fractional fit (a smooth downscale
// beats a ragged pixelated one in a tiny window).
describe("zenFillScale", () => {
  it("snaps to whole device pixels at dpr 1", () => {
    // 1000x760: fit is min(3.125, 3.8) = 3.125 -> 3 (960x600 CSS px).
    expect(zenFillScale(1000, 760, 1)).toBe(3);
    // 1920x1080: fit is min(6, 5.4) = 5.4 -> 5 (1600x1000).
    expect(zenFillScale(1920, 1080, 1)).toBe(5);
    // Exactly the tank size: 1x.
    expect(zenFillScale(320, 200, 1)).toBe(1);
  });

  it("snaps on the device grid, not the CSS grid, at dpr 2", () => {
    // A 390 CSS px phone at dpr 2 is 780 device px wide: 2 device px
    // per tank px = 1 CSS px per tank px (320x200 CSS px).
    expect(zenFillScale(390, 844, 2)).toBe(1);
    // 1000 CSS px at dpr 2 = 2000 device px: 6 device px per tank px
    // = 3 CSS px per tank px (960x600 CSS px again).
    expect(zenFillScale(1000, 760, 2)).toBe(3);
  });

  it("handles fractional device pixel ratios", () => {
    // dpr 1.5, 1000x760: fit 3.125 CSS -> 4.6875 device -> 4 device
    // px per tank px = 2.666... CSS px per tank px.
    expect(zenFillScale(1000, 760, 1.5)).toBeCloseTo(4 / 1.5, 10);
  });

  it("falls back to the fractional fit below 1x", () => {
    // A window smaller than the tank cannot always snap to a whole
    // device pixel per tank pixel; fill fractionally instead of
    // overflowing.
    expect(zenFillScale(300, 200, 1)).toBeCloseTo(0.9375, 10);
    // 160 CSS px at dpr 2 is exactly 320 device px: one whole device
    // pixel per tank pixel still snaps (0.5 CSS px per tank px).
    expect(zenFillScale(160, 100, 2)).toBe(0.5);
    // 100 CSS px at dpr 2 is 200 device px < 320: no whole device
    // pixel fits, so the fractional fit fills.
    expect(zenFillScale(100, 100, 2)).toBeCloseTo(0.3125, 10);
  });

  it("returns 0 only for a degenerate window, never negative", () => {
    // layoutMachine guards empty boxes before calling; the pure
    // function still defines the edge: no room -> no scale.
    expect(zenFillScale(0, 0, 1)).toBe(0);
    expect(zenFillScale(100, 100, 1)).toBeGreaterThan(0);
  });
});
