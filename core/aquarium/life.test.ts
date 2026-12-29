import { describe, expect, it } from "vitest";
import { Cause, cure, eat, lowerHealth, newLife, raiseHealth, randInt,
         rescaleStomach, sanitizeLife, startSickness, stepAge, shock,
         stomachSize, susceptibleTo, vitalityAt, waterReadings,
         worstOutsideIdeal } from "./life.js";
import { DISEASES, WHITE_SPOT } from "./disease.js";
import { tapWater } from "./water.js";
import { makeRng } from "../rng.js";
import { DEFAULT_CARE } from "../data/species.js";
import type { SpeciesCare } from "../data/species.js";

describe("sanitizeLife", () => {
  it("keeps a valid record and clamps the rest", () => {
    const l = sanitizeLife({ health: 140, age: 5, ate: 9, stomach: 4,
                             sick: { disease: 2, amount: 300 },
                             dead: null, clock: { hunger: -3 } });
    expect(l).toMatchObject({ health: 100, age: 5, ate: 4, stomach: 4,
                              sick: { disease: 2, amount: 100 }, dead: null,
                              clock: { hunger: 0 } });
  });

  it("drops what isn't a life", () => {
    expect(sanitizeLife(null)).toBeUndefined();
    expect(sanitizeLife({ health: "ok", age: 1 })).toBeUndefined();
    expect(sanitizeLife({ health: 50, age: 1, sick: { disease: 99 } })!.sick)
      .toBeNull();
  });

  it("rejects a life record with no age", () => {
    expect(sanitizeLife({ health: 50 })).toBeUndefined();
  });

  it("keeps the last valid disease id in a saved record", () => {
    const last = DISEASES.length - 1;
    const life = sanitizeLife({ health: 50, age: 1,
                                sick: { disease: last, amount: 2 } });
    expect(life?.sick?.disease).toBe(last);
  });

  it("keeps a corrupt dead record dead instead of reviving it", () => {
    const dead = (cause: unknown) =>
      sanitizeLife({ health: 0, age: 1, dead: { cause } });
    expect(dead(99)!.dead).toMatchObject({ cause: Cause.oldAge });
    expect(dead(undefined)!.dead).toMatchObject({ cause: Cause.oldAge });
    expect(dead(12)!.dead).toEqual({ cause: 12, at: 0 });
    expect(sanitizeLife({ health: 50, age: 1 })!.dead).toBeNull();
    expect(sanitizeLife({ health: 50, age: 1, dead: null })!.dead).toBeNull();
  });
});

describe("dead fish", () => {
  it("does not start a new sickness", () => {
    const rand = makeRng(7);
    const life = newLife(rand, DEFAULT_CARE, 0);
    life.dead = { cause: Cause.oldAge, at: 0 };
    const ctx = { rand, care: DEFAULT_CARE, weight: 25,
                  events: { died: () => {}, sick: () => {}, recovered: () => {} } };
    startSickness(life, 0, ctx);
    expect(life.sick).toBeNull();
  });

  it("does not eat food", () => {
    const life = newLife(makeRng(8), DEFAULT_CARE, 0);
    life.dead = { cause: Cause.oldAge, at: 0 };
    life.stomach = 5;
    life.ate = 0;
    expect(eat(life, 3)).toBe(3);
    expect(life.ate).toBe(0);
  });
});

describe("stomach size", () => {
  it("is 0.2 × weight, truncated, and never dips as a fish grows", () => {
    expect(stomachSize(25)).toBe(5);
    expect(stomachSize(40)).toBe(8);
    expect(stomachSize(4)).toBe(2);     // 0.8 truncates to 0, floored
    expect(stomachSize(5)).toBe(2);     // and the floor is a real floor
    for (let w = 1; w < 40; w++)
      expect(stomachSize(w + 1)).toBeGreaterThanOrEqual(stomachSize(w));
  });

  it("keeps the eaten share across a rescale, up and down", () => {
    const life = newLife(makeRng(2), DEFAULT_CARE, 0);
    life.stomach = 4; life.ate = 3;      // three quarters full
    rescaleStomach(life, 60);             // a big fish
    expect(life.stomach).toBe(12);
    expect(life.ate / life.stomach).toBeCloseTo(0.75, 1);
    rescaleStomach(life, 20);             // and a small one
    expect(life.stomach).toBe(4);
    expect(life.ate / life.stomach).toBeCloseTo(0.75, 1);
  });

  it("an empty stomach stays empty, not NaN", () => {
    const life = newLife(makeRng(3), DEFAULT_CARE, 0);
    life.stomach = 0; life.ate = 0;
    rescaleStomach(life, 30);
    expect(life.stomach).toBe(6);
    expect(life.ate).toBe(0);
  });

  it("nothing survives outside its stomach, however it got there", () => {
    const life = newLife(makeRng(4), DEFAULT_CARE, 0);
    life.stomach = 5; life.ate = 9;      // a corrupt save or a rounding slip
    rescaleStomach(life, 25);             // same stomach size
    expect(life.ate).toBeLessThanOrEqual(life.stomach);
    life.ate = -3;                        // the mirror case
    rescaleStomach(life, 25);
    expect(life.ate).toBe(0);
  });

  it("ageing a fish into a bigger sprite keeps its meal", () => {
    const rand = makeRng(6);
    const life = newLife(rand, DEFAULT_CARE, 0);
    const ctx = { rand, care: DEFAULT_CARE, weight: 10,          // stomach 2
                  events: { died: () => {}, sick: () => {}, recovered: () => {} } };
    life.stomach = 2; life.ate = 1;
    stepAge(life, 11, false, { ...ctx, weight: 50 });             // stomach 10
    expect(life.stomach).toBe(10);
    // The share it held survived the resize rather than reading empty.
    expect(life.ate / life.stomach).toBeCloseTo(0.5, 1);
  });
});

describe("shock", () => {
  /** A temperature jump past the species' rate of change, which is
   * what hands out White Spot 40% of the time. */
  const shockTemp = (care: SpeciesCare, seed: number) => {
    const rand = makeRng(seed);
    const life = newLife(rand, care, care.adultAge);
    const ctx = { rand, care, weight: 25,
                  events: { died: () => {}, sick: () => {}, recovered: () => {} } };
    return { life, step: shock(life, "temp", care.tolerance.temp.rateOfChange + 1, ctx) };
  };

  it("gives a susceptible species White Spot", () => {
    const { life, step } = shockTemp(DEFAULT_CARE, 3);
    expect(step).toBe("applied");
    expect(life.sick?.disease).toBe(0);
  });

  it("never gives White Spot to a species that does not catch it", () => {
    const meka: SpeciesCare = { ...DEFAULT_CARE, susceptible: [405, 406, 407] };
    for (let seed = 1; seed <= 40; seed++) {
      const { life } = shockTemp(meka, seed);
      expect(life.sick).toBeNull();
    }
    expect(susceptibleTo(meka, 0)).toBe(false);
    expect(susceptibleTo(meka, 5)).toBe(true);
    // A species with no list of its own falls back to the stock five.
    const plain: SpeciesCare = { ...DEFAULT_CARE, susceptible: [] };
    expect(susceptibleTo(plain, 0)).toBe(true);
    expect(susceptibleTo(plain, 7)).toBe(false);
  });

  it("a species immune to White Spot takes the shock as health loss", () => {
    // Deliberate trade-off, and now pinned: an immune species cannot be
    // sickened by the shock, so the same 40% roll falls through to the
    // damage branch every time. Immunity is not armour.
    const meka: SpeciesCare = { ...DEFAULT_CARE, susceptible: [405, 406, 407] };
    const { life, step } = shockTemp(meka, 3);
    expect(step).toBe("applied");       // the shock lands either way
    expect(life.sick).toBeNull();       // as damage, not as sickness
    expect(life.health).toBeLessThan(100);
  });
});

describe("sickness and vitality", () => {
  const ctxFor = (rand: () => number, care: SpeciesCare) => ({
    rand, care, weight: 20,
    events: { died: () => {}, sick: () => {}, recovered: () => {} },
  });

  it("keeps the disease's vitality knockdown until the fish recovers", () => {
    const rand = makeRng(8);
    const care = DEFAULT_CARE;
    const life = newLife(rand, care, 1000);
    const ctx = ctxFor(rand, care);
    // Put vitality on the age curve, where the age step leaves it.
    life.vitalityBase = 50;
    life.vitality = vitalityAt(50, life.age, care);
    const healthy = life.vitality;
    startSickness(life, WHITE_SPOT, ctx);
    const knocked = life.vitality;
    expect(life.sick).not.toBeNull();
    expect(knocked).toBeLessThan(healthy);
    // Age steps run every 11 minutes while the disease runs for weeks:
    // they must not wipe the knockdown back to the curve.
    for (let i = 0; i < 200; i++) stepAge(life, 11, false, ctx);
    expect(life.vitality).toBe(knocked);
    // Recovery returns vitality to the plain age curve.
    cure(life, ctx);
    expect(life.sick).toBeNull();
    expect(life.vitality).toBe(vitalityAt(life.vitalityBase, life.age, care));
    stepAge(life, 11, false, ctx);
    expect(life.vitality).toBe(vitalityAt(life.vitalityBase, life.age, care));
  });

  it("marks new infections, and leaves pre-update sick fish alone", () => {
    const rand = makeRng(9);
    const care = DEFAULT_CARE;
    const ctx = ctxFor(rand, care);
    // A fish infected now is flagged and keeps the knockdown.
    const a = newLife(rand, care, 1000);
    a.vitalityBase = 50;
    a.vitality = vitalityAt(50, a.age, care);
    startSickness(a, WHITE_SPOT, ctx);
    expect(a.sick?.knocked).toBe(true);
    const knocked = a.vitality;
    stepAge(a, 11, false, ctx);
    expect(a.vitality).toBe(knocked);
    // A sick record from an older save carries no flag: sanitizeLife
    // keeps it unflagged, and age steps never apply the knockdown to
    // it — an update does not make somebody's sick fish worse.
    const old = sanitizeLife({ health: 40, age: 1000, sick: { disease: 0, amount: 18 } })!;
    expect(old.sick).toMatchObject({ disease: 0, amount: 18 });
    expect(old.sick!.knocked).toBeUndefined();
    old.vitalityBase = 50;
    old.vitality = vitalityAt(50, old.age, care);
    const before = old.vitality;
    for (let i = 0; i < 50; i++) stepAge(old, 11, false, ctx);
    expect(old.vitality).toBe(before);
    // The flag itself round-trips through a save.
    expect(sanitizeLife({ health: 40, age: 1, sick: { disease: 0, amount: 5, knocked: true } })!
      .sick!.knocked).toBe(true);
    expect(sanitizeLife({ health: 40, age: 1, sick: { disease: 0, amount: 5, knocked: false } })!
      .sick!.knocked).toBeUndefined();
  });
});

describe("worstOutsideIdeal", () => {
  it("is null when every reading is inside the ideal band", () => {
    const r = waterReadings(tapWater(100, 26.5, true));
    expect(worstOutsideIdeal(DEFAULT_CARE, r)).toBeNull();
  });

  it("picks the reading furthest past the ideal edge, as a % of the way to survivable", () => {
    const w = tapWater(100, 26.5, true);
    w.temp = 18; // ideal 22..28, live 19..32: (22-18)*100/(22-19) = 133.3
    let o = worstOutsideIdeal(DEFAULT_CARE, waterReadings(w))!;
    expect(o).toMatchObject({ key: "temp", value: 18, low: true });
    expect(o.pct).toBeCloseTo(400 / 3, 1);
    // Warmer than ideal on the high side: (30-28)*100/(32-28) = 50.
    w.temp = 30;
    o = worstOutsideIdeal(DEFAULT_CARE, waterReadings(w))!;
    expect(o).toMatchObject({ key: "temp", value: 30, low: false });
    expect(o.pct).toBeCloseTo(50, 1);
    // CO2 past its ideal max outranks a slightly warm temp:
    // (68-65)*100/(70-65) = 60 > 50.
    w.temp = 30;
    w.co2 = 68 * 100;
    o = worstOutsideIdeal(DEFAULT_CARE, waterReadings(w))!;
    expect(o.key).toBe("CO2");
    expect(o.pct).toBeCloseTo(60, 1);
  });
});
describe("water readings (C25-14)", () => {
  it("reads the mineral total without the original's 16-bit wrap", () => {
    const w = tapWater(100, 26.5);
    w.calcium = 30000; w.magnesium = 30000;   // 600 mg/L — hard, survivable
    // The original truncates the total to 16 bits, which flips anything
    // past 32768 mg negative; the reading must stay the plain total.
    expect(waterReadings(w).mineral).toBe(600);
    w.calcium = 327.68 * 100; w.magnesium = 0; // exactly the wrap point
    expect(waterReadings(w).mineral).toBeCloseTo(327.68, 5);
  });
});
describe("owner rule regressions", () => {
  const ctxFor = (rand: () => number) => ({
    rand, care: DEFAULT_CARE, weight: 25,
    events: { died: () => {}, sick: () => {}, recovered: () => {} },
  });

  it("includes the upper bound in a random integer", () => {
    expect(randInt(() => 0.999999, 1, 5)).toBe(5);
  });

  it("uses the original vitality divisor for damage", () => {
    const rand = makeRng(1);
    const life = newLife(rand, DEFAULT_CARE, 0);
    life.health = 100;
    life.vitality = 20;
    lowerHealth(life, 20, Cause.oxygen, ctxFor(rand));
    expect(life.health).toBe(100);
  });

  it("keeps the sick healing multiplier", () => {
    const life = newLife(makeRng(2), DEFAULT_CARE, 0);
    life.health = 50;
    life.vitality = 99;
    life.sick = { disease: 0, amount: 1 };
    raiseHealth(life, 20);
    expect(life.health).toBe(51);
  });

  it("starts old age only beyond the life span", () => {
    const rand = makeRng(3);
    const life = newLife(rand, DEFAULT_CARE, 0);
    life.age = DEFAULT_CARE.lifeSpan - 600;
    life.health = 100;
    life.vitality = life.vitalityBase = 0;
    life.clock.old = 0;
    stepAge(life, 600, false, ctxFor(rand));
    expect(life.health).toBe(100);
  });
});
describe("resilience (C25-16: documented unused, behavior pinned)", () => {
  it("sickness wears it down by the severity % and cure restores part of it", () => {
    const rand = makeRng(8);
    const care = DEFAULT_CARE;
    const life = newLife(rand, care, 1000);
    life.resilience = 80;
    const ctx = { rand, care, weight: 20,
                  events: { died: () => {}, sick: () => {}, recovered: () => {} } };
    // White Spot severity 18: 80 - trunc(80*18/100) = 66.
    startSickness(life, WHITE_SPOT, ctx);
    expect(life.resilience).toBe(66);
    // No rule reads resilience; cure restores trunc(66*18/100) = 11.
    cure(life, ctx);
    expect(life.resilience).toBe(77);
    // The save round-trip keeps it (the field stays, unused).
    const back = sanitizeLife(life);
    expect(back?.resilience).toBe(77);
  });
});
