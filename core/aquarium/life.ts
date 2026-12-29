/**
 * A fish's physiology, reimplemented from the original engine: health,
 * hunger, age, water tolerance, sickness and death.
 *
 * Every routine takes `minutes`: the simulated minutes that have
 * accumulated for that aspect of the fish. Like the original, a routine
 * that finds nothing whole to apply yet returns "wait" and the caller
 * keeps accumulating; that is what lets the original's integer health
 * steps add up over hours (see Aquarium).
 */
import { DISEASES, WHITE_SPOT, diseaseIndex } from "./disease.js";
import { DEFAULT_CARE, WATER_TOLERANCES } from "../data/species.js";
import type { SpeciesCare, Tolerance, ToleranceKey } from "../data/species.js";
import type { Water } from "./water.js";

/** Causes of death, in the original's STR# 7100 order (1-based). */
export const CAUSES = [
  "", "Water temperature", "Bad pH level", "Bad gH level", "Bad CO2 level",
  "Nitrate poisoning", "Ammonia poisoning", "Chlorine poisoning",
  "Mineral poisoning", "Lack of oxygen", "Old age", "Drug poisoning",
  "Starvation", "Disease",
] as const;
export const Cause = {
  oxygen: 9, oldAge: 10, drug: 11, starvation: 12, disease: 13,
} as const;

export interface FishLife {
  /** 0 (dead) .. 100. */
  health: number;
  /** Scales every health change: loss × (1.2 − v/99), gain × (1 + v/99).
   * Rises with age to its prime, then falls. */
  vitality: number;
  /** Inherited vitality the age curve builds on (0..99). */
  vitalityBase: number;
  /** A second inherited trait that sickness wears down (1..99). Kept
   * for the original's character record and saves (Start_New_Fish_Sick
   * and Cure_Sick_Fish adjust it), but no rule reads it yet — see
   * docs/ORIGINAL-SIM.md. Currently write-only. */
  resilience: number;
  /** Age in simulated minutes. */
  age: number;
  /** Food units in the stomach, and its size. */
  ate: number;
  stomach: number;
  /** `progress` is growth not yet a whole point of sickness.
   * `knocked` marks an infection that began under the knockdown rule:
   * fish already sick in an older save keep the vitality they were
   * saved with — an update never makes somebody's sick fish worse. */
  sick: { disease: number; amount: number; progress?: number;
          knocked?: boolean } | null;
  dead: { cause: number; at: number } | null;
  /** Simulated minutes each routine has accumulated toward its next
   * whole step. */
  clock: { hunger: number; age: number; health: number; sick: number;
           /** Minutes of old age not yet a whole health point. */
           old?: number };
}

/** What happened: applied (reset the clock), wait (keep accumulating),
 * or the fish died. */
export type Step = "applied" | "wait" | "died";

export interface LifeEvents {
  died(cause: number): void;
  sick(disease: number): void;
  recovered(disease: number): void;
}

export interface LifeCtx {
  care: SpeciesCare;
  rand: () => number;
  events: LifeEvents;
  /** The original's weight: about the geometric mean of the sprite's
   * width and height in pixels. It sizes the stomach and breathing. */
  weight: number;
}

const trunc = Math.trunc;
/** An integer in [lo, hi], like the original's Get_Random_Num. */
export function randInt(rand: () => number, lo: number, hi: number): number {
  return lo + Math.floor(rand() * (hi - lo + 1));
}

export function newLife(rand: () => number, care: SpeciesCare,
                        age: number): FishLife {
  const vitalityBase = randInt(rand, 0, 99);
  return {
    health: randInt(rand, 60, 100),
    vitalityBase,
    vitality: vitalityAt(vitalityBase, age, care),
    resilience: randInt(rand, 1, 99),
    age: Math.max(0, age),
    ate: 0, stomach: 2,
    sick: null, dead: null,
    clock: { hunger: 0, age: 0, health: 0, sick: 0 },
  };
}

/** Vitality over a lifetime (Set_Fish_Character): the inherited base
 * plus up to 30 by the prime of life (0.8 × span), then minus 40 by
 * the end of it. */
export function vitalityAt(base: number, age: number, care: SpeciesCare): number {
  const prime = Math.max(1, trunc(care.lifeSpan * 0.8));
  if (age <= prime)
    return Math.min(99, base + trunc(age / prime * 30));
  // Clamped like every write of the original's characteristics: past
  // 99 the damage factor (1.2 − v/99) would turn damage into healing.
  return Math.max(1, Math.min(99, base + 30 -
    trunc((age - prime) / Math.max(1, care.lifeSpan - prime) * 40)));
}

/** Lower_Fish_Health: `amount` is the original's damage scale (20 per
 * health point at vitality 20). Below the species' sickness threshold
 * each hit has a 1 in 5 chance of starting a disease. */
export function lowerHealth(l: FishLife, amount: number, cause: number,
                            ctx: LifeCtx): Step {
  if (amount <= 0 || l.dead) return "wait";
  const next = l.health - trunc(amount / 20 * (1.2 - l.vitality / 99));
  if (next <= 0) {
    kill(l, cause, ctx);
    return "died";
  }
  if (next === l.health) return "wait";
  l.health = Math.min(100, next);
  if (l.health < ctx.care.unhealthy && !l.sick &&
      randInt(ctx.rand, 1, 5) === 1)
    startSickness(l, pickDisease(ctx), ctx);
  return "applied";
}

/** Raise_Fish_Health: half as effective while sick. */
export function raiseHealth(l: FishLife, amount: number): Step {
  if (amount <= 0 || l.dead) return "wait";
  let a = amount / 20;
  if (l.sick) a *= 0.5;
  a *= 1 + l.vitality / 99;
  if (l.health >= 100) return "applied";
  if (a < 1) return "wait";
  const n = Math.min(100, l.health + trunc(a));
  if (n === l.health) return "wait";
  l.health = n;
  return "applied";
}

export function kill(l: FishLife, cause: number, ctx: LifeCtx, at = 0): void {
  if (l.dead) return;
  l.health = 0;
  l.dead = { cause, at };
  ctx.events.died(cause);
}

/** The disease ids a species can fall sick with: its own list, or the
 * stock list when it names none — the same fallback the original's
 * Pick_Random_Sickness makes. Every infection path asks through this,
 * so a fish immune to a disease never catches it by contagion and the
 * Meka-only ailments (Red Rust, Red Rust B, ARDS) stay out of a stock
 * tank. */
export function diseaseIdsOf(care: SpeciesCare): readonly number[] {
  return care.susceptible.length
    ? care.susceptible : DEFAULT_CARE.susceptible;
}

/** Pick_Random_Sickness: one of the species' diseases, as a table
 * index (−1 when the species lists none the table knows). */
export function pickDisease(ctx: LifeCtx): number {
  const ids = diseaseIdsOf(ctx.care);
  return diseaseIndex(ids[randInt(ctx.rand, 0, ids.length - 1)]!);
}

/** Whether table entry `idx` is one of the species' diseases. */
export function susceptibleTo(care: SpeciesCare, idx: number): boolean {
  const d = DISEASES[idx];
  return !!d && diseaseIdsOf(care).includes(d.id);
}

/** Vitality with the active disease's severity knocked off the age curve
 * (Start_New_Fish_Sick's knockdown, kept while the fish is sick). Computed
 * from the curve rather than subtracted from the current value, so it
 * neither compounds visit over visit nor gets wiped by the next age step,
 * and it returns to the plain curve the moment the fish recovers. */
function vitalitySick(l: FishLife, care: SpeciesCare): number {
  const v = vitalityAt(l.vitalityBase, l.age, care);
  if (!l.sick || !l.sick.knocked) return v;
  const d = DISEASES[l.sick.disease]!;
  return Math.max(1, v - trunc(v * d.severity / 100));
}

/** Start_New_Fish_Sick: the disease knocks the fish's vitality and
 * resilience down by its severity %, and starts at that much sickness. */
export function startSickness(l: FishLife, idx: number, ctx: LifeCtx): void {
  const d = DISEASES[idx];
  if (!d || l.sick || l.dead) return;
  l.sick = { disease: idx, amount: d.severity, knocked: true };
  l.vitality = vitalitySick(l, ctx.care);
  l.resilience = Math.max(1, l.resilience -
    trunc(l.resilience * d.severity / 100));
  ctx.events.sick(idx);
}

/** Cure_Sick_Fish: the lost resilience comes back, and so does the
 * vitality the disease had knocked down. */
export function cure(l: FishLife, ctx: LifeCtx): void {
  if (!l.sick) return;
  const d = DISEASES[l.sick.disease]!;
  l.resilience = Math.min(99, l.resilience +
    trunc(l.resilience * d.severity / 100));
  const idx = l.sick.disease;
  l.sick = null;
  if (!l.dead) l.vitality = vitalityAt(l.vitalityBase, l.age, ctx.care);
  ctx.events.recovered(idx);
}

/** Stomach size, 0.2 × weight, truncated (Calc_Stomach_Size). Floored at
 * two units so the capacity never dips as a fish grows: bare truncation
 * gave weight 4 a stomach of 2 and weight 5 one of 1, so a fish could
 * lose appetite by growing, and a stomach of one unit is under a
 * pellet's three (Eat_Until_Full fills to capacity, so such a fish
 * spoils most of every pellet). */
export function stomachSize(weight: number): number {
  return Math.max(2, trunc(weight * 0.2));
}

/** Resize a fish's stomach to `weight`, keeping the share of it the
 * fish has eaten. Both callers — the growth step (a meal puts size on)
 * and the ageing step (the sprite's weight can land late) — rescale the
 * same way: keeping the eaten units instead of the share would make a
 * fed fish read hungry the moment it grew, and dropping them would lose
 * a meal the fish already ate. */
export function rescaleStomach(l: FishLife, weight: number): void {
  const next = stomachSize(weight);
  if (next !== l.stomach) {
    // A share of nothing is nothing; guard the divide.
    l.ate = l.stomach > 0 ? Math.round(l.ate / l.stomach * next) : 0;
    l.stomach = next;
  }
  // Nothing may sit outside [0, stomach], whatever the path: too much
  // reads permanently full and never eats again, too little (or a
  // negative, from a corrupt save) poisons every fullness ratio.
  l.ate = Math.max(0, Math.min(l.ate, l.stomach));
}

/** 0 full … 1 empty. */
export function hungerOf(l: FishLife): number {
  return l.stomach > 0 ? 1 - l.ate / l.stomach : 1;
}

/** Eat_Until_Full: returns the food units left over. A full meal gives
 * back a little health. */
export function eat(l: FishLife, units: number): number {
  if (l.dead) return units;
  const eaten = Math.max(0, Math.min(units, l.stomach - l.ate));
  l.ate += eaten;
  if (eaten > 0) raiseHealth(l, 30 * eaten / l.stomach);
  return units - eaten;
}

/** Sim_Fish_Hungry (runs once more than an hour has built up): the
 * stomach empties over 18 hours; an empty fish starves slowly. */
export function stepHunger(l: FishLife, minutes: number, catchUp: boolean,
                           ctx: LifeCtx): Step {
  if (minutes <= 60 && !catchUp) return "wait";
  if (l.ate >= 1) {
    const dec = trunc(minutes * l.stomach / 1080);
    if (dec < 1) return "wait";
    l.ate = Math.max(0, l.ate - dec);
    return "applied";
  }
  const loss = minutes / 720 * 100;
  return loss > 5 ? lowerHealth(l, loss, Cause.starvation, ctx) : "wait";
}

/** The water as a fish rates it, in WATER_TOLERANCES order. */
export function waterReadings(w: Water): Record<ToleranceKey, number> {
  const L = w.litres;
  return {
    temp: w.temp, pH: w.pH, gH: w.gH, CO2: w.co2 / L,
    nitrate: w.nitrate / L, ammonia: w.ammonia / L, chlorine: w.chlorine / L,
    // The original truncates the mineral total to 16 bits first, which
    // flips a hard-but-survivable total (past 32768 mg) negative; read
    // the plain truncated total so hard water stays hard (C25-14).
    mineral: trunc(w.calcium + w.magnesium) / L,
  };
}

/** Whether every reading is inside the species' ideal band. */
export function allIdeal(care: SpeciesCare,
                         r: Record<ToleranceKey, number>): boolean {
  return WATER_TOLERANCES.every((k) =>
    r[k] >= care.tolerance[k].idealMin && r[k] <= care.tolerance[k].idealMax);
}

/** How far past the ideal edge a reading `x` is, as a % of the way to the
 * survivable edge: 0 at the ideal edge, 100 at the survivable edge, more
 * past it. The same pct stepWaterHealth damages by. */
export function pctPastIdeal(t: Tolerance, x: number): number {
  return x <= t.idealMax
    ? (t.idealMin - t.liveMin > 0
       ? (t.idealMin - x) * 100 / (t.idealMin - t.liveMin) : 0)
    : (t.liveMax - t.idealMax > 0
       ? (x - t.idealMax) * 100 / (t.liveMax - t.idealMax) : 0);
}

/** The species' worst reading outside its ideal band, with how far past
 * the ideal edge it is (pctPastIdeal) — what the care hints name. null
 * when every reading is ideal. */
export function worstOutsideIdeal(
    care: SpeciesCare, r: Record<ToleranceKey, number>):
    { key: ToleranceKey; value: number; pct: number; low: boolean } | null {
  let worst: { key: ToleranceKey; value: number; pct: number; low: boolean }
    | null = null;
  for (const k of WATER_TOLERANCES) {
    const t = care.tolerance[k], x = r[k];
    if (x >= t.idealMin && x <= t.idealMax) continue;
    const pct = pctPastIdeal(t, x);
    if (pct > 0 && (!worst || pct > worst.pct))
      worst = { key: k, value: x, pct, low: x < t.idealMin };
  }
  return worst;
}

/** Sim_Fish_Health (once more than an hour has built up): ideal water
 * slowly heals; each reading outside the ideal band hurts in proportion
 * to how far it has gone toward the edge of survival, and past it.
 *
 * In the original, a reading that was still ideal also restarted the
 * shared clock, so a single bad reading never built up enough time to
 * hurt unless it was far past survivable. Here the clock restarts only
 * when damage lands, giving the per-time rate the formula describes
 * (about a health point per ten hours at the edge of survival). */
export function stepWaterHealth(l: FishLife, minutes: number, w: Water,
                                catchUp: boolean, ctx: LifeCtx): Step {
  if (minutes <= 60 && !catchUp) return "wait";
  const r = waterReadings(w);
  if (allIdeal(ctx.care, r)) return raiseHealth(l, minutes / 600 * 10);
  let changed = false;
  for (let i = 0; i < WATER_TOLERANCES.length; i++) {
    const k = WATER_TOLERANCES[i]!, t = ctx.care.tolerance[k], x = r[k];
    if (x >= t.idealMin && x <= t.idealMax && x >= t.liveMin && x < t.liveMax)
      continue;
    const pct = pctPastIdeal(t, x);
    const dmg = minutes / 2160 * pct;
    if (dmg < 1) continue;
    const s = lowerHealth(l, Math.min(dmg, 100), i + 1, ctx);
    if (s === "died") return s;
    if (s === "applied") changed = true;
  }
  return changed ? "applied" : "wait";
}

/** Set_*_Rofc_To_Health: a reading that jumps by more than the
 * species' rate of change shocks the fish. A temperature shock gives it
 * White Spot 40% of the time instead. */
export function shock(l: FishLife, k: ToleranceKey, delta: number,
                      ctx: LifeCtx): Step {
  if (l.dead) return "wait";
  const roc = Math.max(1, ctx.care.tolerance[k].rateOfChange);
  const d = Math.abs(delta);
  if (d <= roc) return "wait";
  if (k === "temp" && randInt(ctx.rand, 1, 100) <= 40 && !l.sick &&
      susceptibleTo(ctx.care, WHITE_SPOT)) {
    startSickness(l, WHITE_SPOT, ctx);
    return "applied";
  }
  return lowerHealth(l, d / roc * 250, WATER_TOLERANCES.indexOf(k) + 1, ctx);
}

/** Sim_Fish_Grow (every 11 minutes): ageing, the vitality curve, and
 * old age once the species' life span has passed. */
export function stepAge(l: FishLife, minutes: number, catchUp: boolean,
                        ctx: LifeCtx): Step {
  if (minutes < 11 && !catchUp) return "wait";
  l.age += minutes;
  if (l.age > ctx.care.lifeSpan) {
    // The original applied each 11-minute step on its own, which
    // truncates to nothing live; old age builds up here until it costs
    // a whole point (about ten days to die, as its formula describes).
    const old = (l.clock.old ?? 0) + minutes;
    const s = lowerHealth(l, trunc(old * 100 / 600), Cause.oldAge, ctx);
    if (s === "died") return s;
    l.clock.old = s === "applied" ? 0 : old;
  }
  // Recompute from the curve, then re-apply the active disease's
  // knockdown: without the second step the age routine would erase
  // Start_New_Fish_Sick's vitality hit within one grow step.
  if (!l.dead) l.vitality = vitalitySick(l, ctx.care);
  rescaleStomach(l, ctx.weight);
  return "applied";
}

/** Sim_Fish_Sick: the sickness grows by `growth` points every 12960
 * minutes (9 days), and each point it gains may infect the weakest
 * healthy fish. Once six hours have built up it wears the fish's
 * health down by `minutes × amount ÷ 1440`. Only medicine cures it.
 *
 * `visit` is the minutes since the last call, `minutes` what the damage
 * clock holds. (The original re-applied growth for the whole damage
 * clock on every visit until a health point fell, so past six hours a
 * sickness grew and rolled contagion every minute; here it grows at the
 * rate its formula describes.) */
export function stepSickness(l: FishLife, visit: number, minutes: number,
                             catchUp: boolean, ctx: LifeCtx,
                             spread: (idx: number) => void): Step {
  if (!l.sick || l.dead) return "applied";
  if (l.sick.amount < 1) {
    cure(l, ctx);
    return "applied";
  }
  const d = DISEASES[l.sick.disease]!;
  const progress = (l.sick.progress ?? 0) + d.growth * visit / 12960;
  const grow = trunc(progress);
  l.sick.progress = progress - grow;
  if (grow > 0 && l.sick.amount < 100) {
    l.sick.amount = Math.min(100, l.sick.amount + grow);
    if (d.contagion > 0 && randInt(ctx.rand, 1, 500) <= d.contagion)
      spread(l.sick.disease);
  }
  if (minutes < 360 && !catchUp) return "wait";
  return lowerHealth(l, minutes * l.sick.amount / 1440, Cause.disease, ctx);
}

/** Speed factor (Update_Speed_By_Age): below the sickness threshold a
 * fish loses 1% of its speed per missing health point. */
export function vigorOf(l: FishLife, care: SpeciesCare): number {
  if (l.dead) return 0;
  return l.health < care.unhealthy ? 1 - (care.unhealthy - l.health) / 100 : 1;
}

/** A saved FishLife, validated; undefined when it isn't one (the fish
 * then gets a fresh life). */
export function sanitizeLife(raw: unknown): FishLife | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const num = (v: unknown, lo: number, hi: number): number | null =>
    typeof v === "number" && Number.isFinite(v)
      ? Math.min(hi, Math.max(lo, v)) : null;
  const health = num(o.health, 0, 100), age = num(o.age, 0, 1e9);
  if (health === null || age === null) return undefined;
  const c = (o.clock ?? {}) as Record<string, unknown>;
  const sick = o.sick as Record<string, unknown> | null | undefined;
  const dead = o.dead as Record<string, unknown> | null | undefined;
  // Ids index tables: out of range means corrupt, not "nearest".
  const id = (v: unknown, n: number, lo: number): number | null =>
    Number.isInteger(v) && (v as number) >= lo && (v as number) < n
      ? v as number : null;
  const disease = id(sick?.disease, DISEASES.length, 0);
  const cause = id(dead?.cause, CAUSES.length, 1);
  const stomach = num(o.stomach, 1, 1000) ?? 2;
  return {
    health, age,
    vitality: num(o.vitality, 0, 99) ?? 50,
    vitalityBase: num(o.vitalityBase, 0, 99) ?? 50,
    resilience: num(o.resilience, 1, 99) ?? 50,
    stomach, ate: num(o.ate, 0, stomach) ?? 0,
    sick: disease === null ? null
      : { disease, amount: num(sick?.amount, 0, 100) ?? 1,
          progress: num(sick?.progress, 0, 1) ?? 0,
          // A pre-knockdown-rule save carries no flag: the fish keeps
          // its saved vitality, the update does not sicken it further.
          ...(sick?.knocked === true ? { knocked: true } : {}) },
    // A dead record that is present but corrupt stays dead — mapping
    // an unreadable cause to null would resurrect the fish on load.
    dead: dead ? { cause: cause ?? Cause.oldAge,
                   at: num(dead.at, 0, Number.MAX_SAFE_INTEGER) ?? 0 }
               : null,
    clock: {
      hunger: num(c.hunger, 0, 1e6) ?? 0, age: num(c.age, 0, 1e6) ?? 0,
      health: num(c.health, 0, 1e6) ?? 0, sick: num(c.sick, 0, 1e6) ?? 0,
      old: num(c.old, 0, 1e6) ?? 0,
    },
  };
}
