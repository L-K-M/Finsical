import { describe, expect, it } from "vitest";
import { ART_SCALE } from "./artscale.js";
import { decorScale, GRAVEL_MAX_H, gravelStripHeight } from "./render.js";

describe("decorScale", () => {
  it("draws small and large decor at one shared scale", () => {
    // Amazon_S (273 px tall) and GRASS_S (37 px) keep their 273:37
    // ratio in a 200-px tank: neither reaches the height clamp.
    const tall = 273 * decorScale(273, 200);
    const short = 37 * decorScale(37, 200);
    expect(tall / short).toBeCloseTo(273 / 37, 12);
    expect(decorScale(37, 200)).toBe(ART_SCALE);
  });
  it("clamps art taller than the tank to its height", () => {
    // Vallis_l: 464 px would stand 232 px at half size.
    expect(464 * decorScale(464, 200)).toBeCloseTo(192, 9);
  });
  it("keeps a finite scale for corrupt heights", () => {
    for (const h of [0, -10, NaN, Infinity])
      expect(decorScale(h, 200)).toBe(ART_SCALE);
    expect(decorScale(100, 200)).toBe(ART_SCALE);
    expect(decorScale(1e6, 200) * 1e6).toBeCloseTo(192, 9);
    expect(decorScale(200, 5)).toBe(ART_SCALE);
  });
});

describe("gravelStripHeight", () => {
  it("caps the strip at GRAVEL_MAX_H however tall the art fits", () => {
    // A ~6:1 bed (the Aquazone .grv shape): 169 px at 1000 wide fits
    // 54 px at tank width 320 — the cap holds it to 20 rows.
    expect(gravelStripHeight(1000, 169, 320)).toBe(GRAVEL_MAX_H);
    expect(gravelStripHeight(1000, 169, 320)).toBe(20);
    // Short art keeps its aspect-fit height.
    expect(gravelStripHeight(320, 10, 320)).toBe(10);
    expect(gravelStripHeight(640, 8, 320)).toBe(4);
  });

  it("keeps the Grvl depth record unapplied: its band does not fit the shown rows", () => {
    // Synthetic Grvl record in the layout core/data/macpics.test.ts
    // already uses: two big-endian u16 (front-face height h, floor
    // depth span s) plus four pad bytes. Read as tank pixels — the
    // most favourable reading for applying the record; as strip
    // pixels the band would scale up and fit even less.
    const record = Uint8Array.of(0, 0x35, 0, 0x34, 0, 0, 0, 0);
    const view = new DataView(record.buffer);
    const h = view.getUint16(0); // 53
    const s = view.getUint16(2); // 52
    const bottom = 200; // tank height
    const shown = gravelStripHeight(1000, 169, 320); // rows drawn: 20
    // The original DLL stands an object at depth d (0..400) at
    // bottom - h - s + d*s/400, so the record's band spans
    // [bottom-h-s, bottom-h] = [95, 147] — 105 px tall against the
    // 20 rows the cap shows ([180, 200]). The whole band floats in
    // open water above the drawn strip: the record describes floor
    // the drawing does not show, so the cap stays and the record
    // stays unapplied (lifting the cap would stand fish and decor
    // visibly under the gravel — an owner decision).
    expect(h + s).toBeGreaterThan(shown);
    expect(bottom - h).toBeLessThan(bottom - shown); // front edge above the strip top
    expect(bottom - h - s).toBeLessThan(bottom - shown);
    expect(shown).toBe(GRAVEL_MAX_H);
  });
});
