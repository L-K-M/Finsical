import { describe, expect, it } from "vitest";
import { makeRng } from "../rng.js";
import { DEFAULT_CARE } from "../data/species.js";
import { Aquarium } from "./aquarium.js";
import type { Resident } from "./aquarium.js";
import { newLife } from "./life.js";

function makeFish(id: number, rand: () => number): Resident {
  const life = newLife(rand, DEFAULT_CARE, DEFAULT_CARE.adultAge);
  life.health = 80;
  life.vitality = life.vitalityBase = 50;
  life.stomach = 5;
  life.ate = 0;
  return { id, life, care: DEFAULT_CARE, weight: 25 };
}

function doseThenGap(gapMinutes: number, fishCount: number,
                     medId: number = 1100, ml: number = 300) {
  const rand = makeRng(42);
  const a = new Aquarium(rand);
  a.filter.power = 50;

  const fish: Resident[] = [];
  for (let i = 0; i < fishCount; i++) {
    const f = makeFish(i + 1, rand);
    f.life.sick = { disease: 0, amount: 20 }; // White Spot
    fish.push(f);
  }

  const o2Start = a.water.o2 / a.water.litres;
  const sickStart = fish.reduce((s, f) => s + (f.life.sick?.amount ?? 0), 0);
  a.addMedicine(medId, ml);

  a.advanceMinutes(5, fish);
  if (gapMinutes > 0) a.advanceMinutes(gapMinutes, fish);
  a.advanceMinutes(5, fish);

  const sickEnd = fish.reduce((s, f) => s + (f.life.sick?.amount ?? 0), 0);
  return {
    sickStart,
    sickEnd,
    sickReduced: sickStart - sickEnd,
    cured: fish.filter((f) => !f.life.sick && !f.life.dead).length,
    stillSick: fish.filter((f) => f.life.sick).length,
    dead: fish.filter((f) => f.life.dead).length,
    dosesLeft: a.doses.reduce((s, d) => s + d.ml, 0),
    o2Drop: o2Start - a.water.o2 / a.water.litres,
    health: fish.map((f) => f.life.health),
  };
}

describe("dose during catch-up cures fish (was: dissolved without effect)", () => {
  it("a 70-minute catch-up gap reduces sickness like a 50-minute live gap", () => {
    const live = doseThenGap(50, 1);
    const catchUp = doseThenGap(70, 1);
    // Both gaps must reduce the sick amount — before the fix, the
    // catch-up gap left it untouched (sickReduced === 0).
    expect(live.sickReduced).toBeGreaterThan(0);
    expect(catchUp.sickReduced).toBeGreaterThan(0);
  });

  it("an 8-hour gap reduces sickness across 1, 8, 24 fish", () => {
    for (const fc of [1, 8, 24]) {
      const r = doseThenGap(480, fc);
      expect(r.sickReduced).toBeGreaterThan(0);
      expect(r.dead).toBe(0);
    }
  });

  it("catch-up does not overdose: no deaths, health stays high", () => {
    for (const fc of [1, 8, 24]) {
      const r = doseThenGap(480, fc);
      expect(r.dead).toBe(0);
      for (const h of r.health) expect(h).toBeGreaterThanOrEqual(70);
    }
  });

  it("a saved tank with a dose in progress still works after reload", () => {
    const rand = makeRng(42);
    const a = new Aquarium(rand);
    const f = makeFish(1, rand);
    f.life.sick = { disease: 0, amount: 20 };
    a.addMedicine(1100, 300);
    a.advanceMinutes(5, [f]);

    const saved = JSON.parse(JSON.stringify(a.toJSON()));
    const b = Aquarium.fromJSON(saved, makeRng(1));

    expect(b.doses.length).toBe(1);
    expect(b.doses[0]?.ml).toBeGreaterThan(0);

    const sickBefore = f.life.sick?.amount ?? 0;
    b.advanceMinutes(480, [f]);
    b.advanceMinutes(5, [f]);

    // The reloaded dose must still act on the fish during catch-up.
    const sickAfter = f.life.sick?.amount ?? 0;
    expect(sickAfter).toBeLessThan(sickBefore);
  });
});
