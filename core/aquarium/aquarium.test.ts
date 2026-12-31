import { describe, expect, it, vi } from "vitest";
import * as water from "./water.js";
import { makeRng } from "../rng.js";
import { DEFAULT_CARE } from "../data/species.js";
import type { SpeciesCare } from "../data/species.js";
import { Aquarium } from "./aquarium.js";
import type { Resident } from "./aquarium.js";
import { Cause, newLife, vitalityAt } from "./life.js";
import { DISEASES } from "./disease.js";
import { addElement, acidity, hardness, mixIn, o2Saturation, setElement, tapWater }
  from "./water.js";

const DAY = 24 * 60;

/** Run live, an hour at a time: longer single steps are catch-up. */
function live(a: Aquarium, minutes: number, fish: Resident[]): void {
  for (let m = minutes; m > 0; m -= 60) a.advanceMinutes(Math.min(60, m), fish);
}

/** Make a zero-time guard observable without changing production code. */
function pendingMinute(a: Aquarium): void {
  (a as unknown as { carry: number }).carry = 1;
}

function resident(id: number, rand: () => number,
                  care: SpeciesCare = DEFAULT_CARE): Resident {
  const life = newLife(rand, care, care.adultAge);
  life.health = 80;
  life.vitality = life.vitalityBase = 50;
  life.stomach = 5;
  life.ate = 5;
  return { id, life, care, weight: 25 };
}

describe("water chemistry", () => {
  it("tap water is gH 4 and pH 7, saturated with oxygen", () => {
    const w = tapWater(100, 26);
    expect(w.gH).toBeCloseTo(4, 5);
    expect(w.pH).toBeCloseTo(7, 5);
    expect(w.o2 / 100).toBeCloseTo(7.99, 5);
    expect(w.chlorine / 100).toBeCloseTo(1.1, 5);
  });

  it("looks oxygen saturation up by temperature", () => {
    expect(o2Saturation(16)).toBeCloseTo(9.56);
    expect(o2Saturation(25)).toBeCloseTo(8.11);
    // The original's table starts at 16 °C; colder reads its first entry.
    expect(o2Saturation(10)).toBeCloseTo(9.56);
    expect(o2Saturation(40)).toBeCloseTo(6.83);
  });

  it("softer water with more CO2 is more acidic", () => {
    expect(acidity(1, 30)).toBeLessThan(acidity(10, 30));
    expect(acidity(4, 50)).toBeLessThan(acidity(4, 4));
    expect(hardness(0, 0, 100)).toBe(0.1);
  });

  it("applies a one-unit element addition", () => {
    const w = tapWater(100, 26, true);
    w.protein = 0;
    expect(addElement(w, "protein", 1)).toBe(1);
    expect(w.protein).toBe(1);
  });
});

describe("equipment", () => {
  it("the filter keeps the water aerated", () => {
    const a = new Aquarium(makeRng(1));
    a.water.o2 = 0;
    a.advanceMinutes(10, []);
    expect(a.oxygenDeficit()).toBe(0);
  });

  it("a clean filter breaks down no ammonia; a seasoned one does", () => {
    const clean = new Aquarium(makeRng(1));
    clean.water.ammonia = 100;
    clean.advanceMinutes(DAY, []);
    expect(clean.water.ammonia).toBeCloseTo(100);

    const seasoned = new Aquarium(makeRng(1));
    seasoned.filter.dirt = 40;
    seasoned.water.ammonia = 100;
    seasoned.advanceMinutes(DAY, []);
    // 40% dirt: 50 × 0.03 per day = 1.5 mg, as nitrate twice over.
    expect(seasoned.water.ammonia).toBeCloseTo(98.5, 1);
    expect(seasoned.water.nitrate).toBeCloseTo(3, 1);
    // Cleaning takes out 5 points at a time.
    seasoned.cleanFilter();
    expect(seasoned.filter.dirt).toBeLessThan(40);
  });

  it("filter efficiency is one tent peaking at dirt 50, without cliffs", () => {
    // Ammonia removed in one hour (mg) at a dirt level, with the tank at
    // its ammonia ceiling so the cap doesn't bite: proportional to the
    // efficiency. ORIGINAL-SIM: efficiency rises with dirt to a peak just
    // under 50% and falls to 0 when clogged — one rise, one fall.
    const removed = (dirt: number): number => {
      const a = new Aquarium(makeRng(1));
      a.filter.dirt = dirt;
      a.water.ammonia = 1000; // the 100 L ceiling
      a.advanceMinutes(60, []);
      return 1000 - a.water.ammonia;
    };
    const k = removed(40) / 40; // mg per hour per point of dirt
    // The rising limb is one straight line from spotless (0 removes none).
    expect(removed(0)).toBe(0);
    expect(removed(5) / 5).toBeCloseTo(k, 3);
    expect(removed(10) / 10).toBeCloseTo(k, 3);
    expect(removed(49) / 49).toBeCloseTo(k, 3);
    // The peak is continuous and the falling limb mirrors the rise.
    expect(removed(50)).toBeCloseTo(50 * k, 3);
    expect(removed(75) / 25).toBeCloseTo(k, 3);
    expect(removed(99)).toBeCloseTo(k, 3);
  });

  it("clogs the filter as it removes ammonia", () => {
    const a = new Aquarium(makeRng(1));
    a.filter.dirt = 40;
    a.water.ammonia = 100;
    for (const e of ["protein", "carbohydrate", "fat", "vitamin"] as const)
      a.water[e] = 0;
    a.advanceMinutes(DAY, []);
    expect(a.filter.dirt).toBeGreaterThan(40);
  });

  it("the heater brings the water to its target at watts ÷ litres °C/h", () => {
    const a = new Aquarium(makeRng(1));
    a.water.temp = 20;
    a.setHeaterTarget(26);
    a.advanceMinutes(60, []);
    expect(a.water.temp).toBeCloseTo(20.5, 5);
    a.advanceMinutes(24 * 60, []);
    expect(a.water.temp).toBe(26);
  });

  it("chlorine gasses off in four lit days", () => {
    const a = new Aquarium(makeRng(1), tapWater(100, 26.5));
    a.advanceMinutes(2 * DAY, []);
    expect(a.water.chlorine / 100).toBeCloseTo(0.55, 2);
    a.advanceMinutes(2 * DAY, []);
    expect(a.water.chlorine).toBeCloseTo(0, 5);
  });
});

describe("plants", () => {
  it("photosynthesise by day: oxygen up, CO2 and nitrate down", () => {
    const bare = new Aquarium(makeRng(1));
    const planted = new Aquarium(makeRng(1));
    for (const a of [bare, planted]) {
      a.water.nitrate = 10;
      a.water.co2 = 20;
      // Avoid saturation and the filter's aeration, which would pin O2
      // and hide a sign flip in the plants' term.
      a.water.o2 = 400;
      a.filter.power = 0;
    }
    // Σ w×h÷1000 = 40 reads as a well-planted 100-litre tank.
    planted.plantSize = 40;
    planted.lightOn = true;
    live(bare, DAY, []);
    live(planted, DAY, []);
    // A day: O2 +40 × 0.1 = 4 mg, nitrate 40 × 0.025 = 1 mg, CO2
    // 40 × 0.01 = 0.4 mg.
    expect(planted.water.o2).toBeCloseTo(bare.water.o2 + 4, 6);
    expect(planted.water.nitrate).toBeCloseTo(bare.water.nitrate - 1, 6);
    expect(planted.water.co2).toBeCloseTo(bare.water.co2 - 0.4, 6);
  });

  it("breathe in the dark: oxygen down, CO2 up, nitrate untouched", () => {
    const bare = new Aquarium(makeRng(1));
    const planted = new Aquarium(makeRng(1));
    for (const a of [bare, planted]) {
      a.water.nitrate = 10;
      a.water.co2 = 20;
      a.water.o2 = 400;
      a.filter.power = 0;
    }
    planted.plantSize = 40;
    planted.lightOn = false;
    live(bare, DAY, []);
    live(planted, DAY, []);
    expect(planted.water.o2).toBeCloseTo(bare.water.o2 - 4, 6);
    expect(planted.water.co2).toBeCloseTo(bare.water.co2 + 0.4, 6);
    expect(planted.water.nitrate).toBeCloseTo(bare.water.nitrate, 6);
  });

  it("do nothing at plantSize 0, whatever the light", () => {
    for (const lightOn of [true, false]) {
      const bare = new Aquarium(makeRng(1));
      const idle = new Aquarium(makeRng(1));
      for (const a of [bare, idle]) {
        a.water.co2 = 20;
        a.water.nitrate = 10;
        a.water.o2 = 400;
        a.filter.power = 0;
      }
      idle.lightOn = bare.lightOn = lightOn;
      live(bare, DAY, []);
      live(idle, DAY, []);
      expect(idle.water.o2).toBeCloseTo(bare.water.o2, 6);
      expect(idle.water.co2).toBeCloseTo(bare.water.co2, 6);
      expect(idle.water.nitrate).toBeCloseTo(bare.water.nitrate, 6);
    }
  });

  it("does not issue plant writes at plantSize 0", () => {
    const spy = vi.spyOn(water, "addElement");
    try {
      const a = new Aquarium(makeRng(1));
      a.plantSize = 0;
      a.advanceMinutes(60, []);
      expect(spy.mock.calls.filter(([, element]) => element === "co2"))
        .toHaveLength(0);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("fish", () => {
  it("empties its stomach in 18 hours, then slowly starves", () => {
    const a = new Aquarium(makeRng(2));
    const r = resident(1, makeRng(3));
    live(a, 18 * 60 + 61, [r]);
    expect(r.life.ate).toBe(0);
    const before = r.life.health;
    live(a, 3 * DAY, [r]);
    expect(r.life.health).toBeLessThan(before);
    a.advanceMinutes(60 * DAY, [r]);
    expect(r.life.dead?.cause).toBe(Cause.starvation);
    expect(a.events.some((e) => e.kind === "died" && e.fish === 1)).toBe(true);
  });

  it("heals in ideal water and suffers outside it", () => {
    const a = new Aquarium(makeRng(4));
    const r = resident(1, makeRng(5));
    // A point in ~13 hours at this vitality, before its stomach
    // empties at 18.
    live(a, 17 * 60, [r]);
    expect(r.life.health).toBeGreaterThan(80);

    const b = new Aquarium(makeRng(4));
    const s = resident(1, makeRng(5));
    b.setHeaterTarget(34); // past the stand-in species' 32 °C limit
    b.water.temp = 34;
    live(b, DAY, [s]);
    expect(s.life.health).toBeLessThan(80);
  });

  it("a sudden temperature drop shocks the fish", () => {
    const a = new Aquarium(makeRng(6));
    const fish = Array.from({ length: 20 }, (_, i) => resident(i, makeRng(i)));
    a.water.temp = 34;
    a.changeWater(0.9, 16, fish);
    // Either White Spot (40%) or a health hit, for every fish.
    for (const r of fish)
      expect(r.life.sick !== null || r.life.health < 80).toBe(true);
  });

  it("weakened fish fall sick, and a matching medicine cures them", () => {
    const rand = makeRng(7);
    const a = new Aquarium(rand);
    const r = resident(1, rand);
    r.life.health = 20;
    r.life.sick = { disease: 0, amount: 5 }; // White Spot
    a.addMedicine(1100, 300);                // Green Remedy
    live(a, 8 * 60, [r]);
    expect(r.life.sick).toBeNull();
    expect(a.events).toContainEqual({ kind: "recovered", fish: 1, disease: 0 });
  });

  it("a medicine that doesn't match leaves the disease alone", () => {
    const rand = makeRng(7);
    const a = new Aquarium(rand);
    const r = resident(1, rand);
    r.life.sick = { disease: 3, amount: 5 }; // Chilodonella
    a.addMedicine(1200, 300);                // Methylene Blue: not this one
    live(a, 4 * 60, [r]);
    expect(r.life.sick?.amount).toBe(5);
  });

  it("sickness spreads to the weakest healthy fish", () => {
    const rand = makeRng(8);
    const a = new Aquarium(rand);
    const sick = resident(1, rand), weak = resident(2, rand),
          strong = resident(3, rand);
    sick.life.sick = { disease: 0, amount: 18 };
    weak.life.health = 40;
    strong.life.health = 95;
    for (const r of [sick, weak, strong]) r.life.ate = 5;
    a.advanceMinutes(10 * DAY, [sick, weak, strong]);
    expect(weak.life.sick?.disease).toBe(0);
  });

  it("sickness skips a species that never catches it", () => {
    const rand = makeRng(8);
    const a = new Aquarium(rand);
    // The carrier is a Meka-species fish (Red Rust B only); the only
    // healthy fish in the tank is a stock one that cannot catch it.
    const rustB = DISEASES.findIndex((d) => d.name === "Red Rust B");
    const meka: SpeciesCare =
      { ...DEFAULT_CARE, susceptible: [DISEASES[rustB]!.id] };
    const sick = resident(1, rand, meka);
    const stock = resident(2, rand);
    sick.life.sick = { disease: rustB, amount: 5 };
    stock.life.health = 40;
    for (const r of [sick, stock]) r.life.ate = 5;
    a.advanceMinutes(10 * DAY, [sick, stock]);
    // The Meka-only disease stays out of a stock fish.
    expect(stock.life.sick).toBeNull();
  });

  it("a dead fish decays into ammonia", () => {
    const a = new Aquarium(makeRng(9));
    const r = resident(1, makeRng(9));
    r.life.dead = { cause: Cause.oldAge, at: 0 };
    a.advanceMinutes(DAY, [r]);
    expect(a.water.ammonia).toBeGreaterThan(0);
  });
});

describe("pacing (review regressions)", () => {
  it("a sickness grows a few points a day, not a point a minute", () => {
    const rand = makeRng(21);
    const a = new Aquarium(rand);
    const sick = resident(1, rand);
    sick.life.sick = { disease: 0, amount: 18 }; // White Spot: 35 per 9 days
    const others = [2, 3, 4, 5].map((i) => resident(i, rand));
    live(a, DAY, [sick, ...others]);
    expect(sick.life.sick?.amount).toBeGreaterThanOrEqual(21);
    expect(sick.life.sick?.amount).toBeLessThanOrEqual(22);
    // Four or so growth steps, each a 13% chance to spread.
    expect(others.filter((r) => r.life.sick).length).toBeLessThan(4);
  });

  it("old age kills in live running too", () => {
    const a = new Aquarium(makeRng(22));
    const r = resident(1, makeRng(22));
    r.life.age = DEFAULT_CARE.lifeSpan;
    for (let d = 0; d < 60 && !r.life.dead; d++) {
      r.life.ate = r.life.stomach; // well fed: only age can kill it
      live(a, DAY / 2, [r]);
    }
    expect(r.life.dead?.cause).toBe(Cause.oldAge);
  });

  it("food spoiled after a quiet spell dissolves a unit per 10 minutes", () => {
    const a = new Aquarium(makeRng(23));
    live(a, DAY, []);
    a.spoil(3);
    a.advanceMinutes(10, []);
    expect(a.food).toBe(2);
  });

  it("a dose too dilute to act still dissolves away", () => {
    const rand = makeRng(7);
    const a = new Aquarium(rand);
    const r = resident(1, rand);
    // Green Remedy is strength 6: 10 ml in 100 L can never reach an
    // effective concentration — it must still dissolve and leave
    // doses[] rather than banking up forever.
    a.addMedicine(1100, 10);
    live(a, 60, [r]);
    expect(a.doses).toEqual([]);
    expect(r.life.dead).toBeNull();
  });

  it("a sub-threshold dose topped up inside the window still acts", () => {
    const rand = makeRng(25);
    const a = new Aquarium(rand);
    const r = resident(1, rand);
    r.life.sick = { disease: 0, amount: 1 };
    a.addMedicine(1100, 10);       // alone: 0.6, below threshold
    a.advanceMinutes(8, [r]);      // still inside the batching window
    a.addMedicine(1100, 10);       // top-up: 20 ml can reach c >= 1
    live(a, 60, [r]);
    expect(r.life.sick).toBeNull();
    expect(a.doses).toEqual([]);
  });

  it("a dose in a very large tank still acts instead of banking forever", () => {
    const rand = makeRng(26);
    // 1000 L: one capped release (72 ml of a medicine) is only strength
    // 0.43, but the whole 3000 ml label dose would be 18 — the dose must
    // keep banking until a release can act, not wait forever at the
    // one-hour cap.
    const a = new Aquarium(rand, tapWater(1000, 26.5, true));
    const r = resident(1, rand);
    r.life.sick = { disease: 0, amount: 5 }; // White Spot
    a.addMedicine(1100, 3000);               // Green Remedy, label dose
    live(a, DAY, [r]);
    expect(r.life.sick?.amount ?? 0).toBeLessThan(5);
    live(a, DAY, [r]);
    expect(a.doses).toEqual([]);
    expect(r.life.dead).toBeNull();
  });

  it("a topped-up dose doesn't come out as an overdose", () => {
    const rand = makeRng(24);
    const a = new Aquarium(rand);
    const r = resident(1, rand);
    a.addMedicine(1100, 10);  // too weak for 100 L: it waits
    live(a, 4 * 60, [r]);
    const before = r.life.health;
    a.addMedicine(1100, 300);
    live(a, 60, [r]);
    expect(r.life.health).toBeGreaterThanOrEqual(before);
    expect(r.life.dead).toBeNull();
  });
});

describe("review round 1", () => {
  it("vitality stays within 0..99 past the prime of life", () => {
    for (let age = 0; age <= DEFAULT_CARE.lifeSpan; age += DAY * 30)
      expect(vitalityAt(99, age, DEFAULT_CARE)).toBeLessThanOrEqual(99);
  });

  it("uses the original breathing rate for each tank volume", () => {
    for (const litres of [50, 100, 200]) {
      const rand = makeRng(31);
      const a = new Aquarium(rand, tapWater(litres, 26.5, true));
      a.filter.power = 0;
      const r = resident(1, rand);
      const before = a.water.o2;
      a.advanceMinutes(1, [r]);

      // docs/ORIGINAL-SIM.md specifies a volume divisor for oxygen uptake.
      const uptake = (26.5 * 0.0076 + 0.00496) / 60 * r.weight * 0.096 / litres;
      expect(before - a.water.o2).toBeCloseTo(uptake, 9);
    }
  });

  it("suffocation kills during catch-up as it would live", () => {
    const a = new Aquarium(makeRng(31));
    const r = resident(1, makeRng(31));
    a.filter.power = 0;          // no aeration
    a.water.o2 = 0;
    a.advanceMinutes(360, [r]);  // one catch-up step
    expect(r.life.dead?.cause).toBe(Cause.oxygen);
  });

  it("ignores a zero real-time step with a pending minute", () => {
    const a = new Aquarium(makeRng(32));
    pendingMinute(a);
    a.advance(0, []);
    expect(a.minutes).toBe(0);
  });

  it("ignores a zero minute step with a pending minute", () => {
    const a = new Aquarium(makeRng(32));
    pendingMinute(a);
    a.advanceMinutes(0, []);
    expect(a.minutes).toBe(0);
  });

  it("ignores an infinite time step", () => {
    const a = new Aquarium(makeRng(32));
    a.advance(Infinity, []);
    a.advanceMinutes(Infinity, []);
    expect(a.minutes).toBe(0);
  });

  it("keeps a dose's banked time across a save", () => {
    const a = new Aquarium(makeRng(33));
    a.addMedicine(1100, 30);   // can still reach threshold, so it banks
    a.advanceMinutes(7, []);
    const b = Aquarium.fromJSON(JSON.parse(JSON.stringify(a)), makeRng(1));
    expect(b.doses[0]?.clock).toBe(7);
  });
});

describe("water change", () => {
  it("dilutes what builds up and brings in chlorine", () => {
    const a = new Aquarium(makeRng(10));
    a.water.nitrate = 2000;
    a.food = 10;
    a.addMedicine(900, 100);
    a.changeWater(0.5, 26, []);
    expect(a.water.nitrate).toBeCloseTo(1000);
    expect(a.water.chlorine / 100).toBeCloseTo(0.55);
    expect(a.food).toBe(5);
    expect(a.doses[0]?.ml).toBe(50);
  });

  it("a chlorine remover neutralises it", () => {
    const a = new Aquarium(makeRng(11), tapWater(100, 26.5));
    a.addMedicine(1000, 5);
    a.advanceMinutes(60, []);
    expect(a.water.chlorine).toBe(0);
  });

  it("mixes up to a mineral ceiling, not past it", () => {
    // 100 L just under the calcium and ammonia ceilings (300 and 10
    // mg/L); the fresh water is stronger than either allows.
    const w = tapWater(100, 26, true);
    setElement(w, "calcium", 290 * 100);
    setElement(w, "ammonia", 8 * 100);
    setElement(w, "co2", 30 * 100);
    const fresh = tapWater(50, 26, true);
    fresh.calcium = 400 * 50;
    fresh.ammonia = 20 * 50;
    const d = mixIn(w, fresh, 0.5);
    expect(d).toEqual({
      o2: 0, co2: -750, nitrate: 0, ammonia: 200, chlorine: 0,
      calcium: 1000, magnesium: 0, protein: 0, carbohydrate: 0, fat: 0,
      vitamin: 0, temp: 0, pH: expect.closeTo(0.15, 9), gH: 0,
    });
    expect([w.calcium, w.ammonia, w.co2, w.magnesium])
      .toEqual([30000, 1000, 2250, 1000]);
    expect(w.gH).toBe(20);
    expect(w.pH).toBeCloseTo(7.55, 9);
  });

  it("mixes the requested fraction above one half", () => {
    const w = tapWater(100, 26, true);
    w.nitrate = 1000;
    mixIn(w, tapWater(100, 26, true), 0.9);
    expect(w.nitrate).toBeCloseTo(100, 6);
  });
  it("clamps a zero water change to the minimum fraction", () => {
    const a = new Aquarium(makeRng(10));
    a.food = 100;
    a.changeWater(0, 26, []);
    expect(a.food).toBe(99);
  });

  it("caps oxygen at the mixed temperature's saturation", () => {
    // 36 °C water topped up with a quarter of 16 °C tap water: the mix
    // lands at 31 °C, which holds less than the blended oxygen.
    const w = tapWater(100, 36, true);
    const d = mixIn(w, tapWater(100, 16), 0.25);
    expect(d).toEqual({
      o2: 48, co2: 0, nitrate: 0, ammonia: 0,
      chlorine: expect.closeTo(27.5, 9), calcium: 0, magnesium: 0,
      protein: 0, carbohydrate: 0, fat: 0, vitamin: 0, temp: -5, pH: 0,
      gH: 0,
    });
    expect(w.temp).toBe(31);
    expect(w.o2).toBe(o2Saturation(31) * 100);
    expect(w.o2).toBe(742);
  });
});

describe("time", () => {
  it("runs at `speed` simulated seconds per real second", () => {
    const a = new Aquarium(makeRng(12));
    a.advance(600, []);
    expect(a.minutes).toBe(10);
    a.setSpeed(10);
    a.advance(60, []);
    expect(a.minutes).toBe(20);
    a.setSpeed(0);
    a.advance(600, []);
    expect(a.minutes).toBe(20);
  });

  it("catches a long absence up in six-hour steps", () => {
    const a = new Aquarium(makeRng(13));
    const r = resident(1, makeRng(13));
    a.advanceMinutes(30 * DAY, [r]);
    expect(a.minutes).toBe(30 * DAY);
    // It aged the whole time, up to the six-hour step it starved in. The
    // death is stamped at that step's start, so the age at the end of it
    // is up to one step past the stamp.
    const lived = r.life.dead ? r.life.dead.at : 30 * DAY;
    expect(r.life.age - DEFAULT_CARE.adultAge).toBeGreaterThanOrEqual(lived);
    expect(r.life.age - DEFAULT_CARE.adultAge).toBeLessThanOrEqual(lived + 360);
  });

  it("stamps a catch-up death at its chunk's start, a live death now", () => {
    // Suffocating in the first catch-up chunk: the stamp is the chunk's
    // start (minute 0), so syncLife reads minutes - at = 360 > 60 and
    // finds the corpse sinking, not rising.
    const a = new Aquarium(makeRng(34));
    const r = resident(1, makeRng(34));
    a.filter.power = 0;
    a.water.o2 = 0;
    a.advanceMinutes(360, [r]);
    expect(r.life.dead?.cause).toBe(Cause.oxygen);
    expect(r.life.dead?.at).toBe(0);
    expect(a.minutes - r.life.dead!.at).toBe(360);
    // Live running visits a minute at a time: the stamp is that minute
    // (check at the moment of death, before more time runs).
    const b = new Aquarium(makeRng(35));
    const s = resident(1, makeRng(35));
    b.filter.power = 0;
    b.water.o2 = 0;
    for (let i = 0; i < 200 && !s.life.dead; i++) b.advanceMinutes(1, [s]);
    expect(s.life.dead?.cause).toBe(Cause.oxygen);
    expect(b.minutes - s.life.dead!.at).toBe(1);
  });

  it("dates water-change deaths after catch-up and restore at the current minute", () => {
    const liveTank = new Aquarium(() => 0.9);
    liveTank.advanceMinutes(720, []);
    const restored = Aquarium.fromJSON(liveTank.toJSON(), () => 0.9);
    for (const tank of [liveTank, restored]) {
      const r = resident(1, makeRng(35));
      r.life.health = 1;
      tank.water.temp = 34;
      // A manual change happens outside the last catch-up chunk.
      tank.changeWater(0.9, 16, [r]);
      expect(r.life.dead?.at).toBe(720);
    }
  });

  it("keeps partial minutes across saves, pauses and speed changes", () => {
    let split = new Aquarium(makeRng(14));
    const continuous = new Aquarium(makeRng(14));
    for (const speed of [1, 0, 0.5, 2.5]) {
      for (const a of [split, continuous]) {
        a.setSpeed(speed);
        a.advance(30, []);
      }
      split = Aquarium.fromJSON(JSON.parse(JSON.stringify(split)), makeRng(14));
    }
    expect(continuous.minutes).toBe(2);
    expect(split.minutes).toBe(continuous.minutes);
  });

  it("starts at a minute boundary for older saves and invalid fractions", () => {
    for (const carry of [undefined, -1, 1, 1.25, NaN, Infinity, "0.75"]) {
      const a = Aquarium.fromJSON({ minutes: 12, carry }, makeRng(14));
      a.advanceMinutes(0.5, []);
      expect(a.minutes).toBe(12);
      a.advanceMinutes(0.5, []);
      expect(a.minutes).toBe(13);
    }
  });

  it("survives a save and restore", () => {
    const a = new Aquarium(makeRng(14));
    a.water.nitrate = 123;
    a.filter.dirt = 17;
    a.addMedicine(1100, 40);
    a.setSpeed(2.5);
    const b = Aquarium.fromJSON(JSON.parse(JSON.stringify(a)), makeRng(1));
    expect(b.water.nitrate).toBe(123);
    expect(b.filter.dirt).toBe(17);
    expect(b.doses).toEqual([{ medicine: 1100, ml: 40, clock: 0 }]);
    expect(b.speed).toBe(2.5);
  });

  it("preserves high filter dirt in a save", () => {
    const a = new Aquarium(makeRng(14));
    const b = Aquarium.fromJSON({ ...a.toJSON(), dirt: 75 }, makeRng(1));
    expect(b.filter.dirt).toBe(75);
  });
  it("preserves tank minutes in a save", () => {
    const a = new Aquarium(makeRng(14));
    a.minutes = 123;
    const b = Aquarium.fromJSON(JSON.parse(JSON.stringify(a)), makeRng(1));
    expect(b.minutes).toBe(123);
  });

  it("restores filter, food and waste clocks from a save", () => {
    const a = new Aquarium(makeRng(14));
    a.food = 1;
    a.waste = 2;
    a.advanceMinutes(5, []);
    const expected = { filter: 5, food: 5, waste: 5 };
    expect(a.toJSON().clocks).toMatchObject(expected);
    const b = Aquarium.fromJSON(JSON.parse(JSON.stringify(a)), makeRng(1));
    expect(b.toJSON().clocks)
      .toEqual({ filter: 5, food: 5, waste: 5, feeder: 5 });
  });

  it("restores uneaten food in a save", () => {
    const a = new Aquarium(makeRng(14));
    a.food = 4;
    const b = Aquarium.fromJSON(JSON.parse(JSON.stringify(a)), makeRng(1));
    expect(b.food).toBe(4);
  });

  it("keeps a restored frozen tank safe during a long absence", () => {
    const a = new Aquarium(makeRng(14));
    a.setSpeed(0);
    a.addMedicine(1100, 40);
    const b = Aquarium.fromJSON(JSON.parse(JSON.stringify(a)), makeRng(1));
    const r = resident(1, makeRng(14));
    const before = JSON.stringify({ tank: b.toJSON(), life: r.life });

    b.advance(30 * DAY * 60, [r]);

    expect(b.speed).toBe(0);
    expect(JSON.stringify({ tank: b.toJSON(), life: r.life })).toBe(before);
  });

  it("rejects garbage in a save", () => {
    const b = Aquarium.fromJSON({ water: { temp: "hot", litres: -4 },
                                  speed: 1e9, doses: [{ medicine: 1 }] },
                                makeRng(1));
    expect(b.water.litres).toBe(100);
    expect(b.water.temp).toBe(26.5);
    expect(b.speed).toBe(100);
    expect(b.doses).toEqual([]);
  });
});

describe("breathing (C25-15)", () => {
  it("keeps the established hourly carbon dioxide output", () => {
    const a = new Aquarium(makeRng(36));
    const r = resident(1, makeRng(36));
    a.filter.power = 0;            // no aeration: O2 only falls
    const w = a.water;
    const o2Before = w.o2, co2Before = w.co2;
    a.advanceMinutes(60, [r]);     // a live hour
    const dO2 = w.o2 - o2Before, dCO2 = w.co2 - co2Before;
    expect(dO2).toBeLessThan(0);
    const expected = (w.temp * 0.0076 + 0.0496) * r.weight * 0.096 / 20;
    expect(dCO2).toBeCloseTo(expected, 5);
  });
});

describe("auto-feeder", () => {
  const feeds = (a: Aquarium): number =>
    a.events.filter((e) => e.kind === "feed").length;

  it("trips every 45 minutes of aquarium time while live", () => {
    const a = new Aquarium(makeRng(41));
    live(a, 44, []);
    expect(feeds(a)).toBe(0);
    live(a, 1, []);
    expect(feeds(a)).toBe(1);
    live(a, 45, []);
    expect(feeds(a)).toBe(2);
  });

  it("follows the speed setting, not wall-clock time", () => {
    const a = new Aquarium(makeRng(42));
    a.setSpeed(100);
    a.advance(27, []); // 27 real seconds at 100x = 45 aquarium minutes
    expect(a.minutes).toBeCloseTo(45);
    expect(feeds(a)).toBe(1);
  });

  it("stands still at speed 0 (frozen)", () => {
    const a = new Aquarium(makeRng(43));
    a.setSpeed(0);
    a.advance(DAY * 60, []);
    expect(a.minutes).toBe(0);
    expect(feeds(a)).toBe(0);
  });

  it("drops once per catch-up chunk over a long absence, not per missed interval", () => {
    const a = new Aquarium(makeRng(44));
    a.advanceMinutes(7 * DAY, []); // 28 six-hour chunks, 224 missed intervals
    expect(feeds(a)).toBe(28);
  });

  it("keeps its place in the cycle across a save", () => {
    const a = new Aquarium(makeRng(45));
    live(a, 30, []);
    const b = Aquarium.fromJSON(JSON.parse(JSON.stringify(a)), makeRng(1));
    live(b, 14, []);
    expect(feeds(b)).toBe(0);
    live(b, 1, []);
    expect(feeds(b)).toBe(1);
  });
});
