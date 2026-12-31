import { describe, expect, it } from "vitest";
import { MAX_UNEATEN, SURFACE } from "../core/sim.js";
import { CLOCK_NIGHT_LIGHT, DEMO_NIGHT_LIGHT, lightAt, moonIllumination,
         nightFloor, twilightTint } from "../core/light.js";
import type { Lighting } from "../core/light.js";
import { makeRng } from "../core/rng.js";
import {
  bubbleOffset, bubblePops, bubbleSize, CAUSTIC_TILE_H, CAUSTIC_TILE_W, drawAir,
  causticShimmer, causticTile, causticValue, drawNight, feederPinch, feedPinch,
  feedRoom, murkParams, MURK_BOTTOM, MURK_TOP, MOONBEAM_ALPHA, paintSmudges,
  pelletDrift, PINCH_CENTER_SPREAD, PINCH_MAX, PINCH_SPREAD, REFRACT_ROWS,
  refractShift, SMUDGE_ALPHA, SMUDGE_SPREAD, smudgePrint, sunFactor,
  surfaceAlpha, drawSurface, torchRadius, torchShows,
} from "./water.js";
import type { NightInput } from "./water.js";
import { SURFACE_MAX, SURFACE_W } from "./surface.js";

describe("bubbles", () => {
  it("grow from 1 px at depth to 4 px near the surface", () => {
    expect(bubbleSize(180)).toBe(1);
    expect(bubbleSize(100)).toBe(2);
    expect(bubbleSize(50)).toBe(3);
    expect(bubbleSize(SURFACE + 2)).toBe(4);
    let prev = 0;
    for (let y = 190; y > SURFACE; y -= 0.8) {
      expect(bubbleSize(y)).toBeGreaterThanOrEqual(prev);
      prev = bubbleSize(y);
    }
  });

  it("wobble a pixel or so and keep a stable offset per position", () => {
    for (let y = SURFACE; y < 200; y += 0.8) {
      expect(Math.abs(bubbleOffset(123, y))).toBeLessThanOrEqual(1.4);
    }
    expect(bubbleOffset(40, 90)).toBe(bubbleOffset(40, 90));
    // Different spawn x sway out of step.
    expect(bubbleOffset(40, 90)).not.toBeCloseTo(bubbleOffset(41, 90), 2);
  });

  it("pop exactly on the last tick before the sim removes them", () => {
    expect(bubblePops(SURFACE + 0.8)).toBe(true);
    expect(bubblePops(SURFACE + 0.3)).toBe(true);
    expect(bubblePops(SURFACE + 0.81)).toBe(false);
  });
});

describe("feedRoom", () => {
  it("counts headroom to the sim's drop cap, not past it", () => {
    // The sim refuses a pellet at MAX_UNEATEN (6); room must hit zero
    // there, or the page schedules pellets that can only be refused.
    expect(feedRoom(0)).toBe(MAX_UNEATEN);
    expect(feedRoom(MAX_UNEATEN - 1)).toBe(1);
    expect(feedRoom(MAX_UNEATEN)).toBe(0);
    expect(feedRoom(99)).toBe(0);
    // A corrupt negative count is no worse than an empty tank.
    expect(feedRoom(-3)).toBe(MAX_UNEATEN);
  });
});

describe("feedPinch", () => {
  it("drops pellets within the reach, the first at once", () => {
    const rand = makeRng(7);
    for (let i = 0; i < 500; i++) {
      const p = feedPinch(rand, PINCH_MAX);
      expect(p[0]!.delay).toBe(0);
      for (const q of p) {
        expect(Math.abs(q.dx))
          .toBeLessThanOrEqual(PINCH_CENTER_SPREAD + PINCH_SPREAD);
        expect(q.delay).toBeGreaterThanOrEqual(0);
        expect(q.delay).toBeLessThan(1000);
      }
    }
  });

  it("spreads a full pinch over two or three centers", () => {
    const rand = makeRng(7);
    let wide = false;
    for (let i = 0; i < 500; i++) {
      const dxs = feedPinch(rand, PINCH_MAX)
        .map((q) => q.dx).sort((a, b) => a - b);
      // A pellet reaches its center ± PINCH_SPREAD, so a gap wider than
      // twice that starts a new cluster; three centers cap it at two.
      let gaps = 0;
      for (let j = 1; j < dxs.length; j++)
        if (dxs[j]! - dxs[j - 1]! > PINCH_SPREAD * 2) gaps++;
      expect(gaps).toBeLessThanOrEqual(2);
      if (gaps > 0) wide = true;
    }
    // A single-center pinch can never split — this fails if the
    // centers stop being spread (the behavior this PR adds).
    expect(wide).toBe(true);
  });

  it("drops a small pinch where it was fed", () => {
    const rand = makeRng(7);
    // One or two pellets share a single center: the drop x itself —
    // they must not wander to a center offset meant for big pinches.
    for (const n of [1, 2])
      for (let i = 0; i < 200; i++)
        for (const q of feedPinch(rand, n))
          expect(Math.abs(q.dx)).toBeLessThanOrEqual(PINCH_SPREAD);
  });

  it("drops one pellet per hungry fish, at least one, at most a few", () => {
    const rand = makeRng(7);
    // A sated tank still gets a pellet; a crowd doesn't flood it.
    expect(feedPinch(rand, 0)).toHaveLength(1);
    expect(feedPinch(rand, 3)).toHaveLength(3);
    expect(feedPinch(rand, 24)).toHaveLength(PINCH_MAX);
  });

  it("stays in bounds at the extremes of the random source", () => {
    for (const r of [0, 0.999999]) {
      const p = feedPinch(() => r, PINCH_MAX);
      expect(p).toHaveLength(PINCH_MAX);
      for (const q of p)
        expect(Math.abs(q.dx))
          .toBeLessThanOrEqual(PINCH_CENTER_SPREAD + PINCH_SPREAD);
    }
  });

  it("pellet drift is small and fixed once a pellet settles", () => {
    for (let y = 12; y < 190; y += 0.35)
      expect(Math.abs(pelletDrift(160, y))).toBeLessThanOrEqual(1.3);
    expect(pelletDrift(150, 188)).toBe(pelletDrift(150, 188));
  });
});

describe("caustics", () => {
  it("are deterministic", () => {
    expect(causticTile(0)).toEqual(causticTile(0));
    expect(causticTile(1)).toEqual(causticTile(1));
    expect(causticTile(0)).not.toEqual(causticTile(1));
  });

  it("tile seamlessly", () => {
    for (const layer of [0, 1] as const) {
      for (let y = 0; y < CAUSTIC_TILE_H; y += 3) {
        for (let x = 0; x < CAUSTIC_TILE_W; x += 5) {
          const v = causticValue(x, y, layer);
          expect(causticValue(x + CAUSTIC_TILE_W, y, layer)).toBeCloseTo(v, 9);
          expect(causticValue(x, y + CAUSTIC_TILE_H, layer)).toBeCloseTo(v, 9);
        }
      }
    }
  });

  it("light a sparse web, not a wash", () => {
    for (const layer of [0, 1] as const) {
      const t = causticTile(layer);
      const lit = t.reduce((a, b) => a + b, 0) / t.length;
      expect(lit).toBeGreaterThan(0.05);
      expect(lit).toBeLessThan(0.3);
    }
  });

  it("fade out entirely at night", () => {
    expect(sunFactor(0.3)).toBe(0);
    expect(sunFactor(1)).toBe(1);
    expect(sunFactor(0.65)).toBeCloseTo(0.5);
    // A light timer's night floor is brighter; it is still night.
    expect(sunFactor(0.45, 0.45)).toBe(0);
    expect(sunFactor(1, 0.45)).toBe(1);
  });
});

describe("murkParams", () => {
  it("warns of accumulating organics before fish are distressed", () => {
    expect(murkParams(0.95, 0.25).strength).toBe(0);
    expect(murkParams(0.856, 0.72).strength).toBeCloseTo(0.5);
    expect(murkParams(0.76, 1.2).strength).toBe(1);
    expect(murkParams(0.76, 1.2).particles).toBe(0);
    expect(murkParams(0.3, 1.2).particles).toBe(murkParams(0.3).particles);
    expect(murkParams(0.1, 0.25)).toEqual(murkParams(0.1));
  });

  it("is invisible in clean water", () => {
    for (const q of [1, 0.9, 0.7]) {
      const m = murkParams(q);
      expect(m.strength).toBe(0);
      expect(m.bottom).toBe(0);
      expect(m.particles).toBe(0);
    }
  });

  it("is at full strength and thickest at the gravel by q 0.1", () => {
    for (const q of [0.1, 0]) {
      const m = murkParams(q);
      expect(m.strength).toBe(1);
      expect(m.top).toBe(MURK_TOP);
      expect(m.bottom).toBe(MURK_BOTTOM);
      expect(m.bottom).toBeGreaterThan(m.top);
      expect(m.particles).toBe(40);
    }
  });

  it("eases in monotonically", () => {
    let prev = -1;
    for (let q = 1; q >= 0; q -= 0.05) {
      const s = murkParams(q).strength;
      expect(s).toBeGreaterThanOrEqual(prev);
      prev = s;
    }
    // Smoothstep, not linear: gentle start, halfway at the midpoint.
    expect(murkParams(0.65).strength).toBeLessThan(0.1);
    expect(murkParams(0.4).strength).toBeCloseTo(0.5);
  });

  it("adds 20-40 debris specks only below q 0.5", () => {
    expect(murkParams(0.5).particles).toBe(0);
    expect(murkParams(0.49).particles).toBeGreaterThanOrEqual(20);
    expect(murkParams(0.3).particles).toBeGreaterThan(20);
    expect(murkParams(0.3).particles).toBeLessThan(40);
  });
});

describe("drawAir", () => {
  function recorder(): { ctx: CanvasRenderingContext2D; rects: number[][] } {
    const rects: number[][] = [];
    const ctx = {
      fillStyle: "", globalAlpha: 1, globalCompositeOperation: "",
      createLinearGradient: () => ({ addColorStop: () => {} }),
      fillRect: (...r: number[]) => { rects.push(r); },
    } as unknown as CanvasRenderingContext2D;
    return { ctx, rects };
  }

  it("covers the whole tank above the surface line, and only that", () => {
    const { ctx, rects } = recorder();
    drawAir(ctx, 1);
    expect(rects[0]).toEqual([0, 0, SURFACE_W, SURFACE]);
    // The shading and the frame stay in the air, clear of the water.
    for (const [, y, , h] of rects) expect(y! + h!).toBeLessThanOrEqual(SURFACE);
  });

  it("follows a moving waterline column by column", () => {
    const line = new Int16Array(SURFACE_W).fill(SURFACE);
    line.fill(SURFACE + 2, 100, 110);
    line.fill(SURFACE - 3, 200, 204);
    const { ctx, rects } = recorder();
    drawAir(ctx, 0, line);
    const cover = new Array<number>(SURFACE_W).fill(-1);
    for (const [x, y, w, h] of rects) {
      if (y !== 0 || h! < SURFACE - 3) continue; // the frame
      for (let i = x!; i < x! + w!; i++) cover[i] = h!;
    }
    expect(cover).toEqual([...line]);
  });

  it("keeps the top frame above the highest wave", () => {
    const { ctx, rects } = recorder();
    drawAir(ctx, 0.5, new Int16Array(SURFACE_W).fill(SURFACE));
    const details = rects.filter(([, y, , h]) => !(y === 0 && h! >= SURFACE));
    expect(details.length).toBeGreaterThan(0);
    for (const [, y, , h] of details)
      expect(y! + h!).toBeLessThanOrEqual(SURFACE - SURFACE_MAX);
  });

  it("reuses its shade gradient until a stop actually changes", () => {
    // drawAir runs every frame; the other water gradients are built
    // once and cached, so this one must be too. Its stops are rounded
    // to a whole grey, so the cache key is the pair of stop strings —
    // exact, not a tolerance that could shift the picture.
    let built = 0;
    let last: unknown = null;
    const fills: number[] = [];
    const ctx = {
      get fillStyle(): unknown { return last; },
      set fillStyle(v: unknown) {
        last = v;
        const g = v as { id?: number };
        if (g && typeof g.id === "number") fills.push(g.id);
      },
      globalAlpha: 1, globalCompositeOperation: "",
      createLinearGradient: () => {
        const g = { addColorStop: () => {}, id: ++built };
        last = g;
        return g;
      },
      fillRect: () => {},
    } as unknown as CanvasRenderingContext2D;

    drawAir(ctx, 0.33);
    expect(built).toBe(1);
    drawAir(ctx, 0.33);
    expect(built).toBe(1); // same stops: no new object
    drawAir(ctx, 0.9);
    expect(built).toBe(2); // a different pair of stops rebuilds
    // The gradient is what the air strip itself was filled with.
    expect(fills).toEqual([1, 1, 2]);
  });
});

describe("refraction", () => {
  it("wavers only a band under the surface, fading with depth", () => {
    let top = 0, deep = 0;
    for (let t = 0; t < 600; t += 7) {
      expect(refractShift(SURFACE, t)).toBe(0);
      expect(refractShift(SURFACE + REFRACT_ROWS + 1, t)).toBe(0);
      top = Math.max(top, Math.abs(refractShift(SURFACE + 1, t)));
      deep = Math.max(deep, Math.abs(refractShift(SURFACE + REFRACT_ROWS - 1, t)));
      for (let y = SURFACE; y < SURFACE + REFRACT_ROWS + 2; y++)
        expect(Math.abs(refractShift(y, t))).toBeLessThanOrEqual(2);
    }
    expect(top).toBe(2);
    expect(deep).toBeLessThan(top);
  });

  it("caustic shimmer stays within a couple of pixels", () => {
    const seen = new Set<number>();
    for (let t = 0; t < 900; t += 3)
      for (let b = 0; b < 30; b++) seen.add(causticShimmer(b, t));
    expect(Math.max(...seen)).toBeLessThanOrEqual(3);
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(-3);
    expect(seen.size).toBeGreaterThan(3);
  });
});

describe("torch", () => {
  it("lights at every kind of night and never by day", () => {
    const lampOff: Lighting = { mode: "always", on: 8, off: 22, lamp: false };
    const timer: Lighting = { mode: "timer", on: 8, off: 22, lamp: true };
    const always: Lighting = { mode: "always", on: 8, off: 22, lamp: true };
    const lit = (s: Lighting, minutes: number): boolean =>
      torchShows(lightAt(minutes, s)!, nightFloor(s));
    expect(lit(lampOff, 12 * 60)).toBe(true);
    expect(lit(timer, 2 * 60)).toBe(true); // timer night, 0.45
    expect(lit(timer, 12 * 60)).toBe(false);
    expect(lit(always, 2 * 60)).toBe(false);
    // The demo's night and day, whose light the sim's cycle drives.
    expect(torchShows(DEMO_NIGHT_LIGHT, DEMO_NIGHT_LIGHT)).toBe(true);
    expect(torchShows(1, DEMO_NIGHT_LIGHT)).toBe(false);
  });

  it("comes on once the light is a good way down, not at first dusk", () => {
    for (const floor of [DEMO_NIGHT_LIGHT, CLOCK_NIGHT_LIGHT]) {
      const at = (nightness: number): number => 1 - nightness * (1 - floor);
      expect(torchShows(at(0.3), floor)).toBe(false);
      expect(torchShows(at(0.4), floor)).toBe(true);
    }
  });

  it("widens from 24 to 40 px as the tank darkens, in whole pixels", () => {
    let prev = 0;
    for (let n = -0.5; n <= 1.5; n += 0.01) {
      const r = torchRadius(n);
      expect(Number.isInteger(r)).toBe(true);
      expect(r).toBeGreaterThanOrEqual(Math.max(prev, 24));
      expect(r).toBeLessThanOrEqual(40);
      prev = r;
    }
    expect(torchRadius(0.35)).toBe(24);
    expect(torchRadius(1)).toBe(40);
  });
});

describe("surfaceAlpha", () => {
  it("shows no glint when the waves are off (null center)", () => {
    // With the effect off the line is the original's flat one: no
    // frozen bright segment from the glint's t=0 position. 160 is the
    // midline and 205 is where that frozen glint sat (gx(0) ≈ 0.64·W),
    // so pinning both proves the artifact is gone.
    expect(surfaceAlpha(205, null, 1, false)).toBeCloseTo(0.55, 10);
    expect(surfaceAlpha(0, null, 1, false)).toBeCloseTo(0.55, 10);
    expect(surfaceAlpha(160, null, 1, true)).toBeCloseTo(0.6, 10);
  });

  it("brightens a travelling band when a center is given", () => {
    expect(surfaceAlpha(205, 205, 1, false)).toBeGreaterThan(0.55);
    expect(surfaceAlpha(0, 205, 1, false)).toBeCloseTo(0.55, 10);
    // The old formula's d<9 outer ring never beat the daylight base,
    // so the skirt past the 6-px core is plain base line.
    expect(surfaceAlpha(211, 205, 1, false)).toBeCloseTo(0.55, 10);
    // Out-of-domain sun clamps to 1, so the skirt stays base there too
    // (the old ring would have won at sun=2).
    expect(surfaceAlpha(211, 205, 2, false)).toBeCloseTo(0.55, 10);
    // Negative sun clamps to 0, so the skirt keeps the 0.3 base floor.
    expect(surfaceAlpha(211, 205, -1, false)).toBeCloseTo(0.3, 10);
    // Night dims both the base and the glint.
    expect(surfaceAlpha(205, 205, 0, false)).toBeCloseTo(0.35, 10);
  });
});

describe("glass smudges", () => {
  it("paints each rest as a pair of faint marks around it", () => {
    const marks = smudgePrint({ x: 100, y: 120, n: 7 });
    expect(marks).toHaveLength(2);
    for (const m of marks) {
      expect(m.alpha).toBe(SMUDGE_ALPHA);
      // A print sits on the glass where the fish settled, not pages
      // away from it.
      expect(Math.abs(m.x - 100)).toBeLessThanOrEqual(SMUDGE_SPREAD + 1);
      expect(Math.abs(m.y - 120)).toBeLessThanOrEqual(SMUDGE_SPREAD + 1);
    }
    // The pair straddles the rest point rather than stacking on it.
    expect(marks[0]!.x).not.toBe(marks[1]!.x);
  });

  it("is deterministic per print, and distinct between prints", () => {
    expect(smudgePrint({ x: 50, y: 60, n: 3 }))
      .toEqual(smudgePrint({ x: 50, y: 60, n: 3 }));
    const a = smudgePrint({ x: 50, y: 60, n: 1 });
    const b = smudgePrint({ x: 50, y: 60, n: 2 });
    expect(a).not.toEqual(b);
  });

  it("stacks marks where fish share a corner rather than replacing", () => {
    const marks = [{ x: 80, y: 90, n: 1 }, { x: 82, y: 91, n: 5 }]
      .flatMap(smudgePrint);
    expect(marks).toHaveLength(4);
  });

  it("paints every mark through the passed context, faintly", () => {
    const ellipses: number[][] = [];
    const alphas: number[] = [];
    const ctx = {
      fillStyle: "", globalAlpha: 1,
      beginPath: () => {},
      ellipse: (...a: number[]) => { ellipses.push(a); },
      fill: () => { alphas.push(ctx.globalAlpha); },
    } as unknown as CanvasRenderingContext2D;
    const marks = smudgePrint({ x: 10, y: 20, n: 9 });
    paintSmudges(ctx, marks);
    expect(ellipses).toHaveLength(2);
    expect(alphas).toEqual([SMUDGE_ALPHA, SMUDGE_ALPHA]);
    // Resets globalAlpha to 1 when it finishes — the file's draw
    // helpers share that convention; it does not restore a prior value.
    expect(ctx.globalAlpha).toBe(1);
  });
});

describe("drawSurface line runs", () => {
  /** Mock ctx recording each fillRect with its alpha and composite. */
  function recorder() {
    const rects: { x: number; y: number; w: number; h: number;
                   a: number; op: string }[] = [];
    const ctx = {
      fillStyle: "", globalAlpha: 1, globalCompositeOperation: "",
      fillRect: (x: number, y: number, w: number, h: number) => {
        rects.push({ x, y, w, h, a: ctx.globalAlpha,
                     op: ctx.globalCompositeOperation });
      },
    } as unknown as CanvasRenderingContext2D;
    return { ctx, rects };
  }
  /** The line's own rects: source-over, one row tall (the underside
   * band draws screen-blended below the line). */
  const lineRects = (rects: ReturnType<typeof recorder>["rects"]) =>
    rects.filter((r) => r.op === "source-over" && r.h === 1);

  it("paints a flat line as a single run", () => {
    const { ctx, rects } = recorder();
    const line = new Int16Array(SURFACE_W).fill(SURFACE);
    drawSurface(ctx, line, 1, null, false);
    const runs = lineRects(rects);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.x).toBe(0);
    expect(runs[0]!.y).toBe(SURFACE);
    expect(runs[0]!.w).toBe(SURFACE_W);
    expect(runs[0]!.a).toBeCloseTo(0.3 + 0.25 * 1, 12);
  });

  it("keeps every column's row and alpha exactly as the formula gives", () => {
    const { ctx, rects } = recorder();
    const line = new Int16Array(SURFACE_W).fill(SURFACE);
    line.fill(SURFACE - 2, 100, 110); // a crest
    line.fill(SURFACE + 1, 200, 205); // a trough
    const sun = 0.8, t = 12345;
    drawSurface(ctx, line, sun, t, false);
    const gx = SURFACE_W / 2 + (Math.sin(t * 0.011) * 0.6 +
      Math.sin(t * 0.027 + 1) * 0.4) * SURFACE_W * 0.42;
    const coverage = new Map<number, number>();
    for (const r of lineRects(rects))
      for (let x = r.x; x < r.x + r.w; x++) {
        // A run may only span columns that share its row.
        expect(r.y).toBe(line[x]!);
        coverage.set(x, r.a);
      }
    expect(coverage.size).toBe(SURFACE_W);
    for (let x = 0; x < SURFACE_W; x++) {
      const slope = Math.abs(line[Math.min(SURFACE_W - 1, x + 1)]! -
                             line[Math.max(0, x - 1)]!);
      const expected = Math.min(1, surfaceAlpha(x, gx, sun, false) +
                                    slope * 0.18 * sun);
      expect(coverage.get(x)).toBeCloseTo(expected, 12);
    }
  });

  it("uses a handful of rects on calm water with the glint travelling", () => {
    const { ctx, rects } = recorder();
    const line = new Int16Array(SURFACE_W).fill(SURFACE);
    drawSurface(ctx, line, 1, 999, false);
    const runs = lineRects(rects);
    expect(runs.length).toBeGreaterThan(0);
    expect(runs.length).toBeLessThan(20); // not one per column
    // The runs still cover the whole line, left to right, no gaps.
    let x = 0;
    for (const r of runs) {
      expect(r.x).toBe(x);
      x += r.w;
    }
    expect(x).toBe(SURFACE_W);
  });
});
describe("drawNight", () => {
  /** A mock context that counts gradient builds, transforms and fills. */
  function nightCtx() {
    let built = 0, transforms = 0;
    const fills: unknown[] = [];
    const ctx = {
      fillStyle: "" as unknown,
      globalCompositeOperation: "",
      save: () => {}, restore: () => {},
      transform: () => { transforms++; },
      createLinearGradient: () => {
        built++;
        return { addColorStop: () => {} };
      },
      fillRect: () => { fills.push(ctx.fillStyle); },
    } as unknown as CanvasRenderingContext2D;
    return { ctx, built: () => built, transforms: () => transforms, fills };
  }

  const DEMO: Lighting = { mode: "demo", on: 8, off: 22, lamp: true };
  const TIMER: Lighting = { mode: "timer", on: 8, off: 22, lamp: true };
  /** core/light.ts counts lunations from this new moon (its comment). */
  const NEW_MOON_MS = Date.UTC(2000, 0, 6, 18, 14);
  let fullMs = NEW_MOON_MS;
  while (moonIllumination(fullMs) < 0.99) fullMs += 3_600_000;

  /** A demo-cycle dusk ramp: twilightTint is non-null at these cycles. */
  const dusk = (cycle: number): NightInput => ({
    light: 0.5, lighting: DEMO, minutes: 12 * 60, cycle, moonMs: fullMs,
  });
  /** A timer night outside the ramps, so only the moonbeam can draw. */
  const timerNight = (moonMs: number): NightInput => ({
    light: CLOCK_NIGHT_LIGHT, lighting: TIMER, minutes: 23 * 60,
    cycle: 0, moonMs,
  });

  it("multiplies the night veil and lifts the shadows at the demo floor", () => {
    const { ctx, fills } = nightCtx();
    drawNight(ctx, { light: DEMO_NIGHT_LIGHT, lighting: DEMO, minutes: 0,
      cycle: 0.08, moonMs: NEW_MOON_MS });
    expect(fills).toEqual(["rgb(70,90,150)", "rgb(26,34,60)"]);
  });

  it("builds no gradient and fills nothing in full daylight", () => {
    const { ctx, built, fills } = nightCtx();
    drawNight(ctx, { light: 1, lighting: DEMO, minutes: 12 * 60,
      cycle: 0.08, moonMs: fullMs });
    expect(built()).toBe(0);
    expect(fills).toEqual([]);
  });

  it("reuses the tint gradient until its stops actually change", () => {
    // The two cycles must really move the alpha's third decimal,
    // or the cache would have nothing to rebuild for.
    const a = twilightTint(DEMO, 0, 0.35)!, b = twilightTint(DEMO, 0, 0.36)!;
    expect(Math.min(1, 2 * a.a).toFixed(3))
      .not.toBe(Math.min(1, 2 * b.a).toFixed(3));
    const { ctx, built } = nightCtx();
    drawNight(ctx, dusk(0.35));
    expect(built()).toBe(1);
    drawNight(ctx, dusk(0.35));
    expect(built()).toBe(1); // same stops: no new object
    drawNight(ctx, dusk(0.36));
    expect(built()).toBe(2); // the alpha moved: a new gradient
    drawNight(ctx, dusk(0.36));
    expect(built()).toBe(2);
  });

  it("rebuilds for a different context instead of reusing a foreign gradient", () => {
    const a = nightCtx(), b = nightCtx();
    drawNight(a.ctx, dusk(0.35));
    drawNight(a.ctx, dusk(0.35));
    expect(a.built()).toBe(1); // a's own cache holds
    drawNight(b.ctx, dusk(0.35));
    expect(b.built()).toBe(1); // b builds its own, not a's
    drawNight(a.ctx, dusk(0.35));
    expect(a.built()).toBe(1); // a's slot is untouched by b
  });

  it("caches the moonbeam on its alpha and draws no beam at new moon", () => {
    const { ctx, built, transforms } = nightCtx();
    drawNight(ctx, timerNight(fullMs));
    expect(built()).toBe(1);
    expect(transforms()).toBe(1);
    drawNight(ctx, timerNight(fullMs));
    expect(built()).toBe(1); // the moon barely moved: same alpha string
    expect(transforms()).toBe(2); // the beam still draws, from the cache
    const later = fullMs + 3 * 24 * 3_600_000;
    // Sanity: three days on, the beam's alpha string really changes.
    expect((MOONBEAM_ALPHA * moonIllumination(later)).toFixed(3))
      .not.toBe((MOONBEAM_ALPHA * moonIllumination(fullMs)).toFixed(3));
    drawNight(ctx, timerNight(later));
    expect(built()).toBe(2); // the alpha moved: a new gradient
    expect(transforms()).toBe(3);
    drawNight(ctx, timerNight(NEW_MOON_MS));
    expect(built()).toBe(2); // no beam at new moon: nothing rebuilt
    expect(transforms()).toBe(3); // and nothing drawn
  });
});

describe("feederPinch (look before it feeds)", () => {
  it("drops nothing while food still lies on the gravel", () => {
    const rand = makeRng(11);
    for (const uneaten of [1, 2, 6])
      expect(feederPinch(rand, 5, uneaten)).toEqual([]);
  });

  it("drops nothing when nobody is hungry", () => {
    expect(feederPinch(makeRng(12), 0, 0)).toEqual([]);
  });

  it("sizes the portion to the number of fish that eat", () => {
    expect(feederPinch(makeRng(13), 1, 0).length).toBe(1);
    expect(feederPinch(makeRng(13), 3, 0).length).toBe(3);
    // a full tank is capped, not flooded
    expect(feederPinch(makeRng(13), 24, 0).length).toBe(PINCH_MAX);
    // the pellets are an ordinary pinch (first lands at once)
    expect(feederPinch(makeRng(14), 4, 0)[0]!.delay).toBe(0);
  });
});
