/** The good-owner guard test: an owner who looks at the tank once or
 *  twice a day, reads exactly the care hints Tank Stats would show
 *  (the real deriveStats over a sendState-shaped payload) and does
 *  what they say — nothing else — must keep at least 90 % of 1, 6 and
 *  24 fish alive for 90 days.
 *
 *  Fails on main and on #562 (one pinch per press starves; the
 *  chlorine hint makes twice-daily owners dose Chlorine Remover,
 *  which adds ammonia). The full 90-day grid (3 visit rhythms x 4
 *  fish counts x 10 seeds, run as batched harness jobs outside CI)
 *  pinned the numbers quoted in web/statsmodel.ts; this file is the
 *  fast guard for CI. */
import { describe, expect, it } from "vitest";
import { Sim, PELLET_UNITS, MAX_UNEATEN } from "../core/sim.js";
import { hungerOf } from "../core/aquarium/life.js";
import { HUNGER_SEEK, QUALITY_SEEK } from "../core/tuning.js";
import { MEDICINES } from "../core/aquarium/disease.js";
import { deriveStats, type StatsInput } from "./statsmodel.js";

const HUNGER_SNACK = 0.1; // foodFor's seek gate, core/sim.ts
const STEP_MIN = 60;       // 60 tank minutes per step, as the full-grid runs
const ROT_MIN = 45 / 60;   // a pellet rots after 0.75 tank-min

function payload(sim: Sim, food: number, foodSettled: number): StatsInput {
  const a = sim.aquarium, w = a.water, L = w.litres;
  return {
    fish: sim.fish.map((f) => ({
      id: f.id, species: f.species, hunger: f.hunger, state: f.state,
      ...(f.life ? { health: f.life.health,
        sick: f.life.sick?.disease ?? null,
        dead: f.life.dead?.cause ?? null } : {}),
    })),
    waterQuality: sim.waterQuality,
    aquarium: { litres: L, temp: w.temp, pH: w.pH, gH: w.gH, o2: w.o2 / L,
      co2: w.co2 / L, nitrate: w.nitrate / L, ammonia: w.ammonia / L,
      chlorine: w.chlorine / L, oxygenSat: 1 - a.oxygenDeficit(),
      heaterTarget: a.heater.target, heaterMin: a.heater.min,
      heaterMax: a.heater.max, filterDirt: a.filter.dirt,
      doses: a.doses.map((d) => ({ id: d.medicine, ml: d.ml })),
      speed: a.speed, days: a.minutes / 1440,
      change: { fraction: 0.2, temp: a.heater.target } },
    tickCount: sim.tickCount,
    food, foodSettled,
    light: sim.light,
    lighting: { mode: "always", on: 8, off: 22, lamp: true },
    journal: [],
  } as StatsInput;
}

/** One 90-day run. Returns the number of fish alive at the end. */
function ownerRun(rhythm: "daily" | "twice", n: number, seed: number,
                    days = 90): number {
  const sim = new Sim({ width: 320, height: 200 }, seed);
  for (let i = 0; i < n; i++)
    sim.addFish({ x: 40 + (i * 37) % 240, y: 60 + (i * 53) % 100 });
  const a = sim.aquarium;
  const visitEvery = rhythm === "daily" ? 1440 : 720;
  let pending: { at: number }[] = [];
  let fedToday = 0, lastDay = -1;

  const refused = () => sim.waterQuality <= QUALITY_SEEK;
  const resolvePellets = (): void => {
    let progress = true;
    while (progress && pending.length) {
      progress = false;
      const elig = sim.residents().filter((r) => !r.life.dead &&
        hungerOf(r.life) > HUNGER_SNACK && !refused());
      if (elig.length) {
        elig.sort((x, y) => hungerOf(y.life) - hungerOf(x.life));
        pending.shift();
        const left = a.feed(elig[0]!, PELLET_UNITS);
        if (left > 0) a.spoil(left);
        progress = true;
      }
    }
    for (let i = pending.length - 1; i >= 0; i--)
      if (a.minutes - pending[i]!.at >= ROT_MIN) {
        a.spoil(PELLET_UNITS);
        pending.splice(i, 1);
      }
  };
  const feedPinch = (): void => {
    const hungry = sim.fish.filter((f) => f.state !== "dead" &&
      f.hunger > HUNGER_SEEK).length;
    const room = Math.max(0, MAX_UNEATEN - pending.length);
    if (room <= 0) return;
    const count = Math.min(5, Math.max(1, Math.floor(Math.min(hungry, room))));
    for (let i = 0; i < count; i++) pending.push({ at: a.minutes });
  };
  const feedUntilNotHungry = (): void => {
    for (let click = 0; click < 30; click++) {
      if (!sim.fish.some((f) => f.state !== "dead" && f.hunger > HUNGER_SEEK))
        break;
      feedPinch();
      resolvePellets();
    }
  };
  const feedTarget = (target: number): void => {
    let dropped = 0;
    for (let click = 0; click < 25 && dropped < target; click++) {
      const before = pending.length;
      feedPinch();
      const added = pending.length - before;
      if (added <= 0) break;
      dropped += added;
      resolvePellets();
    }
    fedToday += dropped;
  };
  const changeWater = (): void => {
    pending = pending.filter((p) => a.minutes - p.at < 1);
    sim.changeWater(0.2, a.heater.target);
  };
  const dose = (name: string): void => {
    const m = MEDICINES.find((x) => x.name === name);
    if (!m) return;
    const ml = Math.round(m.dosePer10L * a.water.litres / 10);
    a.addMedicine(m.id, Math.min(10000, ml));
  };
  const removeBody = (): void => {
    const i = sim.fish.findIndex((f) => f.life?.dead);
    if (i >= 0) sim.removeFish(sim.fish[i]!.id);
  };
  const actOnHints = (advice: string[]): void => {
    for (const h of advice) {
      if (/fouling the water — remove it/.test(h)) removeBody();
      if (/Chlorine Remover/.test(h)) dose("Chlorine Remover");
      if (/Ammonia is building up|Nitrate is high|Water is foul/.test(h))
        changeWater();
      if (/filter is clogging/.test(h)) a.cleanFilter();
      if (/Fish are hungry|is starving/.test(h)) {
        if (/two pellets per fish/.test(h)) {
          // "a day": never more than two per fish per day, even on two visits.
          const alive = sim.fish.filter((f) => f.state !== "dead").length;
          const budget = Math.max(0, Math.round(2 * alive) - fedToday);
          if (budget > 0) feedTarget(budget);
        } else if (/until (?:they|it) stop/.test(h)) feedUntilNotHungry();
        else feedPinch();
      }
      if (!/in the water/.test(h) && /treat the tank with|then use/.test(h)) {
        const m = /treat the tank with|then use/.exec(h)!;
        const tail = h.slice(m.index + m[0].length);
        const med = MEDICINES.filter((x) => x.kind === 1 && tail.includes(x.name))
          .sort((x, y) => tail.indexOf(x.name) - tail.indexOf(y.name))[0];
        if (med) dose(med.name);
      }
    }
  };

  const totalMin = days * 1440;
  while (a.minutes < totalMin - 1e-9) {
    sim.advanceLife(STEP_MIN * 60);
    sim.tickCount += STEP_MIN * 30;
    resolvePellets();
    sim.events.splice(0);
    const t = a.minutes;
    const day = Math.floor(t / 1440);
    if (day !== lastDay) { lastDay = day; fedToday = 0; }
    if (t > 0 && t % visitEvery < STEP_MIN) {
      const st = deriveStats(payload(sim, pending.length,
        pending.filter((p) => t - p.at >= ROT_MIN).length));
      actOnHints(st.advice);
    }
  }
  resolvePellets();
  return sim.residents().filter((r) => !r.life.dead).length;
}

describe("good owner: following the real care hints keeps 90% alive for 90 days", () => {
  for (const rhythm of ["daily", "twice"] as const)
    for (const n of [1, 6, 24])
      for (const seed of [1, 2, 3])
        it.concurrent(
          `${rhythm} visit, ${n} fish, seed ${seed}`,
          () => {
            const alive = ownerRun(rhythm, n, seed);
            expect(alive / n, `${rhythm}/${n}/seed${seed}: ${alive}/${n} alive`)
              .toBeGreaterThanOrEqual(0.9);
          },
          60000,
        );
});
