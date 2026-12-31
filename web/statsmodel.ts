/**
 * Tank-stats derivations for the optional stats window — pure functions
 * so vitest can pin the guidance rules without a DOM. Input is the
 * tank page's `state` bus payload (web/main.ts postState); feeding
 * thresholds come from core/tuning.ts, which the sim uses too, so the
 * advice tracks what the sim actually does.
 */
import { DUSK_LIGHT, hourLabel, sanitizeLighting } from "../core/light.js";
import { HUNGER_SEEK, QUALITY_SEEK } from "../core/tuning.js";
import { MEDICINES, DISEASES, dissolveRate } from "../core/aquarium/disease.js";
import { conditionLabel, diseaseName } from "./lifecopy.js";
import { fishLabel } from "./fishname.js";
import { latestEntry, sanitizeDiary } from "./diary.js";
import type { DiaryEntry } from "./diary.js";

export interface StatsFish {
  species?: string;
  name?: string;
  hunger?: number; // 0 full .. 1 starving
  state?: string;
  health?: number;        // 0..100
  sick?: number | null;   // disease index
  dead?: number | null;   // cause of death
  /** The fish's worst water reading outside its species' ideal band, as
   * the tank page reports it (core/aquarium/life.ts worstOutsideIdeal).
   * Absent from older tanks' payloads; untrusted here like everything. */
  outside?: unknown;
  age?: number;           // simulated minutes
  lifeSpan?: number;      // species life span in simulated minutes
}

/** A validated `outside` reading. */
export interface OutOfBand {
  name: string;
  key: string;   // a WATER_TOLERANCES key
  value: number;
  pct: number;   // % of the way from the ideal edge to the survivable edge
  low: boolean;  // below the ideal band (vs above it)
  idealTemp?: [number, number]; // this fish's range, in °C
}

/** The tank page's aquariumState() payload: water per litre and the
 * equipment settings. */
export interface AquariumInput {
  litres?: number; temp?: number; pH?: number; gH?: number;
  o2?: number; co2?: number; nitrate?: number; ammonia?: number;
  chlorine?: number; organics?: number; oxygenSat?: number;
  heaterTarget?: number; heaterMin?: number; heaterMax?: number;
  filterDirt?: number; doses?: { id?: number; ml?: number }[];
  speed?: number; days?: number;
  change?: { fraction?: number; temp?: number };
  /** Worst-case species tolerances, from the tank page. Used for
   *  the nitrate and ammonia hints. */
  nitrateIdealMax?: number; nitrateLiveMax?: number;
  ammoniaIdealMax?: number;
}
export interface StatsInput {
  fish?: StatsFish[];
  waterQuality?: number; // 1 clean .. 0 foul
  food?: number;         // pellets in the water
  foodSettled?: number;  // pellets rotting on the gravel
  light?: number;        // 0.3 night .. 1 day
  lighting?: unknown;    // core/light.ts Lighting, validated here
  tickCount?: number;    // 30 ticks per second
  aquarium?: AquariumInput;
  journal?: unknown;
}

/** Water readings and equipment, ready to show; NaN-safe. */
export interface WaterStats {
  litres: number; temp: number; pH: number; gH: number; o2: number;
  oxygenPct: number; co2: number; nitrate: number; ammonia: number;
  chlorine: number; organics: number; heaterTarget: number; heaterMin: number;
  heaterMax: number; filterDirt: number; speed: number; days: number;
  doses: { name: string; ml: number; kind: number; cures: number;
           minutesLeft: number }[];
  change: { fraction: number; temp: number };
  nitrateIdealMax: number; nitrateLiveMax: number;
  ammoniaIdealMax: number;
}

export interface TankStats {
  fishCount: number;
  /** Mean hunger across fish — null with an empty tank. */
  avgHunger: number | null;
  hungriest: { name: string; hunger: number } | null;
  seeking: number;
  startled: number;
  /** 0..100 */
  waterPct: number;
  food: number;
  foodSettled: number;
  phase: "day" | "night";
  /** "Night (lights on at 08:00)" under the timer, else the phase. */
  lightLabel: string;
  uptimeMin: number;
  /** Highest tank-age milestone reached, if any: shown while the
   *  diary has nothing yet. */
  milestone: string | null;
  /** The diary's latest entry of note (diary.ts latestEntry), or null. */
  latestDiary: string | null;
  /** The diary, newest first, as Tank Stats' diary window lists it. */
  diary: DiaryEntry[];
  /** Ordered care hints — the most urgent first, capped at two. */
  advice: string[];
  /** Names and diseases of the sick fish, and the count of bodies. */
  sick: { name: string; disease: number }[];
  /** Old fish (past 80% of life span) with low health — age is one possible cause. */
  old: { name: string }[];
  dead: number;
  /** The living fish's worst reading outside its species' ideal band, if
   * any is far enough out to matter — null on old tanks' payloads. */
  outOfBand: OutOfBand | null;
  water: WaterStats | null;
}

/** Hunger at or above which a fish is reported as "starving". */
export const HUNGER_STARVING = 0.85;
/** Avg hunger that warrants a feeding hint. */
const HUNGER_FEED = 0.55;
/** A care warning before saturation reaches the no-oxygen damage state.
 * This is a UI threshold, not a change to the aquarium's life rules. */
const OXYGEN_WARN_PCT = 50;
/** An out-of-band reading warrants a hint from this far past the ideal
 * edge (a % of the way to the survivable edge) — below that the sim's
 * damage is negligible and the hint would nag. */
const OUTSIDE_HINT_PCT = 25;
/** Tolerance keys the hint list already covers with their own wording. */
const OUTSIDE_DEDICATED = new Set(["chlorine", "ammonia", "nitrate"]);
const OUTSIDE_KEYS = new Set(
  ["temp", "pH", "gH", "CO2", "nitrate", "ammonia", "chlorine", "mineral"]);

/** Validate an untrusted `outside` payload field. */
function validOutside(raw: unknown): Omit<OutOfBand, "name"> | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.key !== "string" || !OUTSIDE_KEYS.has(o.key)) return null;
  if (typeof o.value !== "number" || !Number.isFinite(o.value)) return null;
  if (typeof o.pct !== "number" || !Number.isFinite(o.pct) || o.pct < 0)
    return null;
  const reading = { key: o.key, value: o.value, pct: o.pct, low: o.low === true };
  const { idealMin, idealMax } = o;
  if (o.key === "temp" &&
      typeof idealMin === "number" && Number.isFinite(idealMin) &&
      typeof idealMax === "number" && Number.isFinite(idealMax) &&
      idealMin <= idealMax && (reading.low ? o.value < idealMin : o.value > idealMax))
    return { ...reading, idealTemp: [idealMin, idealMax] };
  return reading;
}

/** Number.isFinite, not ??: a NaN payload mustn't render "NaN%" and
 * silently pass the advice checks below. */
const fin = (v: number | undefined, d: number): number =>
  Number.isFinite(v) ? v! : d;

/** The aquarium payload with every number checked. */
export function deriveWater(a: AquariumInput | undefined): WaterStats | null {
  if (!a || typeof a !== "object") return null;
  const n = (v: unknown, d = 0): number =>
    typeof v === "number" && Number.isFinite(v) ? v : d;
  const doses = Array.isArray(a.doses) ? a.doses : [];
  return {
    litres: n(a.litres, 100), temp: n(a.temp), pH: n(a.pH, 7), gH: n(a.gH),
    o2: n(a.o2), oxygenPct: Math.round(n(a.oxygenSat, 1) * 100),
    co2: n(a.co2), nitrate: n(a.nitrate), ammonia: n(a.ammonia),
    chlorine: n(a.chlorine), organics: n(a.organics),
    heaterTarget: n(a.heaterTarget, 26.5),
    heaterMin: n(a.heaterMin, 16), heaterMax: n(a.heaterMax, 36),
    filterDirt: Math.min(100, Math.max(0, n(a.filterDirt))),
    speed: n(a.speed, 1), days: Math.max(0, n(a.days)),
    doses: doses.flatMap((d) => {
      const m = MEDICINES.find((x) => x.id === d?.id);
      if (!m) return [];
      const ml = Math.round(n(d.ml));
      return [{ name: m.name, ml, kind: m.kind, cures: m.cures,
                minutesLeft: Math.ceil(ml / dissolveRate(m.kind)) }];
    }),
    change: { fraction: n(a.change?.fraction, 0.2), temp: n(a.change?.temp, 26.5) },
    nitrateIdealMax: n(a.nitrateIdealMax, 8), nitrateLiveMax: n(a.nitrateLiveMax, 40),
    ammoniaIdealMax: n(a.ammoniaIdealMax, 2),
  };
}

/** O2 cost per ml for a medicine, computed from its perMl data in
 *  core/aquarium/disease.ts. Measured: Methylene Blue at the label dose
 *  (300ml in 100L) drops O2 from 7.86 to 0.20 mg/L over 4h with the
 *  filter on; with the filter off it kills all fish within 4h. Green
 *  Remedy's cost is negligible (the original patches it from -5 to
 *  -0.05). Rust Remedy adds CO2, not O2 cost. */
function medicineO2Cost(name: string): number {
  const m = MEDICINES.find((x) => x.name === name);
  return m ? Math.abs(m.perMl.o2 ?? 0) : 0;
}

/** How many label doses a disease needs before it is cured, estimated
 *  from its starting severity. Measured over 20 seeds per disease:
 *  each 300ml dose releases about 15
 *  effective batches, each reducing sickness by trunc(strength×ml/L),
 *  minus regrowth during the ~5h treatment — a net of about 15 points
 *  per dose. Diseases starting at severity 15 or above therefore need
 *  a second dose; milder ones are cured in one. */
function dosesNeeded(disease: number): number {
  const d = DISEASES[disease];
  if (!d) return 1;
  return Math.max(1, Math.ceil(d.severity / 15));
}

/** Medicines that cure a disease, by name, safest first (lowest O2
 *  cost). Green Remedy covers everything Methylene Blue does and more,
 *  at a hundredth of the oxygen cost — it must be named first. */
export function curesFor(disease: number): string[] {
  return MEDICINES.filter((m) => m.kind === 1 && (m.cures >> disease & 1))
    .sort((a, b) => medicineO2Cost(a.name) - medicineO2Cost(b.name))
    .map((m) => m.name);
}

/** Format a cure list. When a cheap cure exists, name only the cheap
 *  ones: Methylene Blue at the label dose costs 13.5 mg/L of oxygen
 *  per dose at 100 L and has suffocated fish in the good-owner runs,
 *  so naming it next to Green Remedy makes an obedient owner lose
 *  fish to the remedy. Only when every cure is costly does the hint
 *  name them, with the oxygen warning. */
function formatCures(cures: string[]): string {
  const safe = cures.filter((c) => medicineO2Cost(c) < 1);
  if (safe.length > 0) return safe.join(" or ");
  return `${cures.join(" or ")} — uses up oxygen; keep the filter running`;
}

export function deriveStats(s: StatsInput): TankStats {
  const all = (s.fish ?? []).filter((f): f is StatsFish => !!f);
  const isDead = (f: StatsFish): boolean => Number.isInteger(f.dead);
  // Care is about the living: a body neither hungers nor swims.
  const fish = all.filter((f) => !isDead(f));
  const hungries = fish
    .filter((f): f is StatsFish & { hunger: number } =>
      Number.isFinite(f.hunger))
    .map((f) => ({ name: fishLabel(f), hunger: f.hunger! }));
  const avgHunger = hungries.length
    ? hungries.reduce((a, f) => a + f.hunger, 0) / hungries.length
    : null;
  const worst = hungries.length
    ? hungries.reduce((a, f) => (f.hunger > a.hunger ? f : a))
    : null;
  const water = Math.min(1, Math.max(0, fin(s.waterQuality, 1)));
  const light = fin(s.light, 1);
  const phase = light > DUSK_LIGHT ? "day" : "night";
  const uptimeMin = Math.floor(fin(s.tickCount, 0) / 30 / 60);
  const diary = sanitizeDiary(s.journal);
  // The worst out-of-band reading across the living fish.
  let outOfBand: OutOfBand | null = null;
  for (const f of fish) {
    const o = validOutside(f.outside);
    if (o && (!outOfBand || o.pct > outOfBand.pct))
      outOfBand = { name: fishLabel(f), ...o };
  }
  const stats: TankStats = {
    fishCount: fish.length,
    avgHunger,
    hungriest: worst,
    seeking: fish.filter((f) => f.state === "seek").length,
    startled: fish.filter((f) => f.state === "startle").length,
    waterPct: Math.round(water * 100),
    food: fin(s.food, 0),
    foodSettled: fin(s.foodSettled, 0),
    phase,
    lightLabel: lightLabel(phase, s.lighting),
    uptimeMin,
    milestone: milestone(uptimeMin),
    latestDiary: latestEntry(diary)?.event ?? null,
    diary: diary.slice().reverse(),
    advice: [],
    sick: fish.filter((f) => Number.isInteger(f.sick))
      .map((f) => ({ name: fishLabel(f), disease: f.sick! })),
    old: fish.filter((f) => conditionLabel(f) === "Old")
      .map((f) => ({ name: fishLabel(f) })),
    dead: all.filter(isDead).length,
    outOfBand,
    water: deriveWater(s.aquarium),
  };
  stats.advice = advice(stats, water);
  return stats;
}

function lightLabel(phase: "day" | "night", raw: unknown): string {
  const name = phase === "day" ? "Day" : "Night";
  const l = sanitizeLighting(raw);
  if (!l.lamp) return `${name} (lamp off)`;
  // Equal hours keep the lights on, so there's no switch to announce.
  if (l.mode !== "timer" || l.on === l.off) return name;
  return phase === "day" ? `${name} (lights off at ${hourLabel(l.off)})`
    : `${name} (lights on at ${hourLabel(l.on)})`;
}

/** Format a list of names with a cap: at most three, then "and N more"
 * so a tank full of sick fish cannot grow the hint without limit. */
function formatNames(names: string[]): string {
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  const more = names.length - 3;
  return `${names[0]}, ${names[1]}, ${names[2]} and ${more} more`;
}

/** "about 4 hours" / "35 minutes" — rough time left for a dose. */
function formatMinutesLeft(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  return `about ${hours} hour${hours === 1 ? "" : "s"}`;
}

/** The sick-fish care hint: every sick fish named (capped at three
 * per disease, then "and N more"), with correct cures. When one
 * medicine cures every disease present, name it; otherwise name which
 * medicine treats which disease — joining all cures with "or" could
 * send the owner to buy a medicine that does not help one of the fish.
 *
 * When a medicine is already dissolving in the water, the hint says
 * what is true instead of repeating "treat with X": name the medicine
 * that is working, how long until it has dissolved, and "wait" — an
 * owner who obeys a second "treat" advice gives an overdose. If the
 * dissolving medicine does not treat the illness, name the one that
 * does and say to wait for the wrong one to finish first. */
function sickHint(sick: { name: string; disease: number }[],
                  water: WaterStats | null): string {
  const byDisease = new Map<number, string[]>();
  for (const f of sick) {
    const names = byDisease.get(f.disease) ?? [];
    names.push(f.name);
    byDisease.set(f.disease, names);
  }

  const parts: string[] = [];
  for (const [disease, names] of byDisease)
    parts.push(`${formatNames(names)} ` +
      `${names.length === 1 ? "has" : "have"} ${diseaseName(disease)}`);
  const who = parts.join("; ");

  // An illness without a cure is said once, at the end: there is no
  // medicine to wait for or to give next, and the rest of the hint
  // belongs to the fish that can be helped.
  const incurable = [...byDisease.keys()].filter((d) => !curesFor(d).length);
  if (incurable.length === byDisease.size) return `${who} — no known cure.`;
  for (const d of incurable) byDisease.delete(d);
  const lost = incurable.map((d) => ` ${diseaseName(d)} has no known cure.`)
    .join("");
  return `${who} — ${treatment(byDisease, water)}${lost}`;
}

/** What to do about illnesses that all have a cure. */
function treatment(byDisease: ReadonlyMap<number, string[]>,
                   water: WaterStats | null): string {
  // dissolving medicines (kind 1) — water treatments don't act on fish
  const dissolving = (water?.doses ?? []).filter((d) => d.kind === 1);

  if (dissolving.length > 0) {
    // Which of the present diseases does a dissolving medicine cure?
    const covered = new Set<number>();
    let maxMin = 0;
    for (const d of dissolving) {
      maxMin = Math.max(maxMin, d.minutesLeft);
      for (const disease of byDisease.keys())
        if (d.cures >> disease & 1) covered.add(disease);
    }
    const timeStr = formatMinutesLeft(maxMin);
    const medNames = [...new Set(dissolving.map((d) => d.name))].join(" and ");
    const allCovered = covered.size === byDisease.size;

    if (allCovered) {
      const cap = timeStr.charAt(0).toUpperCase() + timeStr.slice(1);
      // For diseases that need more than one dose (measured: White Spot,
      // Red Rust, Tailrot all need 2+), tell the owner to re-dose after
      // this one dissolves — otherwise they wait forever.
      const maxDoses = Math.max(...[...byDisease.keys()].map(dosesNeeded));
      const redose = maxDoses > 1
        ? ` One dose isn't enough: give the next when this one has dissolved.`
        : "";
      return `${medNames} is in the water and working. ` +
        `${cap} until it has dissolved; wait, don't add more.${redose}`;
    }

    if (covered.size === 0) {
      // The dissolving medicine treats none of the present diseases.
      const diseaseNames = [...byDisease.keys()]
        .map((d) => diseaseName(d)).join(" or ");
      // Single disease: just name the cure. Multiple: prefix each with
      // its disease so the owner knows which medicine is for which fish.
      const single = byDisease.size === 1;
      const cureParts: string[] = [];
      for (const [disease] of byDisease) {
        const formatted = formatCures(curesFor(disease));
        cureParts.push(single
          ? formatted
          : `${diseaseName(disease)}: ${formatted}`);
      }
      return `${medNames} is in the water, but it doesn't treat ` +
        `${diseaseNames}. Wait ${timeStr}, then use ` +
        `${cureParts.join("; ")}.`;
    }

    // Partial coverage: some diseases covered, some not.
    const uncovered = [...byDisease.keys()].filter((d) => !covered.has(d));
    const coveredNames = [...covered].map((d) => diseaseName(d)).join(" and ");
    const byCure = new Map<string, string[]>();
    for (const d of uncovered) {
      const cure = formatCures(curesFor(d));
      byCure.set(cure, [...byCure.get(cure) ?? [], diseaseName(d)]);
    }
    const needed = [...byCure].map(([cure, names]) =>
      `${names.join(" and ")} ${names.length === 1 ? "needs" : "need"} ` +
      cure).join("; ");
    return `${medNames} is working on ${coveredNames} ` +
      `(${timeStr} left). ${needed}; wait for it to finish first.`;
  }

  // No medicine dissolving: the #537 intersection logic.
  let common: string[] | null = null;
  for (const d of byDisease.keys()) {
    const cures = curesFor(d);
    common = common === null ? cures
      : common.filter((c) => cures.includes(c));
  }
  if (common && common.length > 0) {
    const maxDoses = Math.max(...[...byDisease.keys()].map(dosesNeeded));
    const redose = maxDoses > 1
      ? ` One dose isn't enough: give the next when this one has dissolved.`
      : "";
    return `treat the tank with ${formatCures(common)}.${redose}`;
  }

  const cureParts: string[] = [];
  for (const [disease] of byDisease) {
    const redose = dosesNeeded(disease) > 1
      ? " (one dose isn't enough; give the next when it has dissolved)"
      : "";
    cureParts.push(
      `${diseaseName(disease)}: ${formatCures(curesFor(disease))}${redose}`);
  }
  return `${cureParts.join("; ")}.`;
}
/** Percentage of the way from the ideal edge to the survivable edge:
 *  0 at the ideal edge, 100 at the survivable edge. */
function pctPastIdeal(idealMax: number, liveMax: number, x: number): number {
  if (x <= idealMax) return 0;
  if (liveMax <= idealMax) return 100;
  return (x - idealMax) * 100 / (liveMax - idealMax);
}

/** How far past the ideal edge nitrate may climb before its hint. Nitrate
 *  harms slowly, so the hint can wait: in 90-day good-owner runs it never
 *  rose above 1.44 mg/L, so thresholds of 8, 12, 16 and 20 mg/L all kept
 *  the same fish. The highest tested, 20 mg/L, is 37.5 % of the way from
 *  the ideal edge (8) to the survivable edge (40). Ammonia kills quickly
 *  and the cure takes days, so its hint fires at the ideal edge itself. */
const NITRATE_HINT_PCT = 37.5;

function advice(st: TankStats, water: number): string[] {
  const w = st.water;
  const canFeed = water > QUALITY_SEEK;

  // ---- Water problems, most urgent first ----
  // Each entry carries an urgency rank (lower = more urgent) used only
  // for the cross-kind comparison below.
  const waterProblems: { urgency: number; hint: string }[] = [];

  // Chlorine and low oxygen are the acute killers — they kill within
  // hours, so they must never be hidden by a fish-level hint (#403's
  // deliberate call). When both are true they share ONE sentence and
  // therefore one slot.
  // Chlorine from a normal water change (20-25% of 1.1 mg/L tap
  // chlorine = 0.22-0.28 mg/L) gasses off within a day and measured
  // kills no fish, so below 0.3 mg/L the hint stays silent. Above that
  // it informs but never advises Chlorine Remover: at the label dose
  // that remedy adds 1.25 mg/L ammonia and costs 2.5 mg/L oxygen per
  // dose at 100 L — in the good-owner runs that killed twice-daily
  // owners' fish, while the chlorine itself killed none.
  const hasChlorine = !!w && w.chlorine > 0.3;
  const hasLowOxygen = !!w && w.oxygenPct < OXYGEN_WARN_PCT;
  if (hasChlorine && hasLowOxygen)
    waterProblems.push({ urgency: 1, hint:
      "Chlorine is in the water and oxygen is low — let the filter " +
      "aerate the water; the chlorine gasses off within a day or two, " +
      "nothing to do." });
  else if (hasChlorine)
    waterProblems.push({ urgency: 1, hint:
      "Chlorine is in the water after a big change — it gasses off " +
      "within a day or two, nothing to do." });
  else if (hasLowOxygen)
    waterProblems.push({ urgency: 1, hint:
      "Oxygen is low: reduce crowding in Tank Overview and " +
      "let the filter aerate the water." });

  // A dead fish fouls the water: a water problem, after chlorine and
  // oxygen.
  const deadHint = st.dead
    ? `${st.dead > 1 ? `${st.dead} dead fish are` : "A dead fish is"} ` +
      "fouling the water — remove it in Tank Overview."
    : null;
  if (deadHint) waterProblems.push({ urgency: 2, hint: deadHint });

  if (!canFeed)
    waterProblems.push({ urgency: 3, hint:
      "Water is foul — fish won't eat until it clears. " +
      "Stop feeding and change some water, or let the filter " +
      "catch up." });

  if (w) {
    // Both hints follow the most sensitive living species, but need not
    // share a percentage: ammonia kills quickly and the cure takes days,
    // so it warns at the ideal edge. In 90-day good-owner runs (10 seeds,
    // 1/6/12/24 fish, daily and twice-daily visits), 2 mg/L kept 23.2 to
    // 24.0 of 24 fish alive (12 fish: 11.7 to 12.0); 3 mg/L dropped to
    // 12.3 and 19.9. Below 2 mg/L no more fish lived and the hint showed
    // inside the ideal range on 3 and 1 days at 12 fish, 13.8/14.9 and
    // 7.8/8.0 days at 24 fish. Six fish never reached 1 mg/L.
    if (w.ammonia >= w.ammoniaIdealMax)
      waterProblems.push({ urgency: 4, hint:
        "Ammonia is building up — change some water. A filter " +
        "breaks it down once it has some dirt in it." });
    if (pctPastIdeal(w.nitrateIdealMax, w.nitrateLiveMax, w.nitrate) >= NITRATE_HINT_PCT)
      waterProblems.push({ urgency: 5, hint:
        "Nitrate is high — change some water." });
    if (w.filterDirt > 80)
      waterProblems.push({ urgency: 6, hint:
        "The filter is clogging — clean it, a little at a time." });
  }
  // A living fish's worst reading outside its species' ideal band. Keys
  // with their own hint above (chlorine, ammonia, nitrate) are skipped so
  // two hints never say the same thing (#539's hint, kept in #537's
  // water slot).
  if (st.outOfBand && st.outOfBand.pct >= OUTSIDE_HINT_PCT &&
      !OUTSIDE_DEDICATED.has(st.outOfBand.key))
    waterProblems.push({ urgency: 7, hint: outOfBandHint(st.outOfBand) });

  // ---- Fish problems, most urgent first ----
  const fishProblems: { urgency: number; hint: string }[] = [];

  if (st.sick.length > 0)
    fishProblems.push({ urgency: 2, hint: sickHint(st.sick, st.water) });

  // Feeding hints keep their if/else-if relationship from main: a high
  // average says "fish are hungry"; a single starving fish beneath a
  // fine average says "X is starving". Both stay gated on canFeed —
  // the sim refuses food in foul water. Both name the AMOUNT, never
  // "until they stop begging": begging ends at hunger 0.75, which is
  // one pellet for a small fish and measured to underfeed, while the
  // stomach empties in 18 h and three or four pellets a day rot on the
  // gravel and foul the water (16-63 % alive at 12-24 fish after 90
  // days). Two pellets per fish a day is the measured sweet spot
  // (92-100 % alive at 1-24 fish in the same runs).
  if (canFeed) {
    if (st.avgHunger !== null && st.avgHunger >= HUNGER_FEED)
      fishProblems.push({ urgency: 4, hint:
        "Fish are hungry — press F (or click above the waterline) " +
        "for about two pellets per fish a day; more only rots on the " +
        "gravel." });
    else if (st.hungriest && st.hungriest.hunger >= HUNGER_STARVING)
      fishProblems.push({ urgency: 3, hint:
        `${st.hungriest.name} is starving — feed now, about two ` +
        "pellets per fish a day; uneaten pellets rot on the gravel." });
  }

  if (st.foodSettled > 0 && canFeed && water < 0.7)
    fishProblems.push({ urgency: 5, hint:
      "Uneaten food is rotting on the gravel — " +
      "feed a little less at a time." });

  // Age alone cannot establish why health is low.
  if (st.old.length > 0) {
    const names = st.old.map((f) => f.name);
    fishProblems.push({ urgency: 6, hint:
      `${formatNames(names)} ${names.length === 1 ? "is" : "are"} old. ` +
      "Check the water and make sure they’re eating." });
  }

  // ---- Empty tank ----
  if (!st.fishCount && !st.dead)
    return ["No fish yet — choose Import Add-ons… in the Tank menu."];

  // ---- Slot assignment: one place for fish, one for water ----
  // Neither kind can hide the other. First place goes to the worst
  // danger overall; second place to the worst problem of the other
  // kind. When one kind has nothing to say, the other gets both.
  if (waterProblems.length === 0 && fishProblems.length === 0)
    return ["The tank is healthy — nothing needed."];
  if (waterProblems.length === 0)
    return fishProblems.slice(0, 2).map((p) => p.hint);
  if (fishProblems.length === 0)
    return waterProblems.slice(0, 2).map((p) => p.hint);

  const worstWater = waterProblems[0]!;
  const worstFish = fishProblems[0]!;
  // The dead fish goes ahead of the fish's place: one click removes it
  // and its hint. Chlorine, low oxygen and a fish under treatment stay
  // for days and could fill both places while the body rots unseen.
  if (deadHint && worstWater.hint !== deadHint)
    return [worstWater.hint, deadHint];
  // Lower urgency wins; ties go to water — chemistry affects the
  // whole tank at once, and chlorine/oxygen kill within hours.
  if (worstWater.urgency <= worstFish.urgency)
    return [worstWater.hint, worstFish.hint];
  return [worstFish.hint, worstWater.hint];
}

/** Adjective by tolerance key and side, for the out-of-band hint. */
const OUTSIDE_ADJ: Record<string, [string, string]> = {
  temp: ["cold", "warm"],
  pH: ["acidic", "alkaline"],
  gH: ["soft", "hard"],
  CO2: ["low in carbon dioxide", "high in carbon dioxide"],
  mineral: ["low in minerals", "high in minerals"],
};
const OUTSIDE_UNIT: Record<string, string> = { temp: " °C", gH: " °dH" };

/** What the owner can do about an out-of-band reading, per key and side
 * (low, high). `meds` name medicines exactly as MEDICINES does and
 * `controls` name Aquarium methods — the test in statsmodel.test.ts pins
 * that every one of them still exists, so a hint can never name a control
 * the program doesn't have. Where nothing helps, the text says so. */
export interface OutsideAction {
  text: string;
  meds?: string[];
  controls?: string[];
}
export const OUTSIDE_ACTIONS: Record<string, [OutsideAction, OutsideAction]> = {
  temp: [
    { text: "Raise the heater (Keeping tab) or change some warmer water.",
      controls: ["setHeaterTarget", "changeWater"] },
    { text: "Lower the heater (Keeping tab) or change some cooler water.",
      controls: ["setHeaterTarget", "changeWater"] },
  ],
  pH: [
    { text: "Add pH Up (Keeping tab).",
      meds: ["pH Up"], controls: ["addMedicine"] },
    { text: "Add pH Down (Keeping tab).",
      meds: ["pH Down"], controls: ["addMedicine"] },
  ],
  gH: [
    { text: "Change some water — tap water is gH 4.",
      controls: ["changeWater"] },
    { text: "Add Hardness Minus (Keeping tab) or change some water.",
      meds: ["Hardness Minus"], controls: ["addMedicine", "changeWater"] },
  ],
  CO2: [
    { text: "No medicine changes CO2 — growing plants use it up by day.",
      controls: [] },
    { text: "Change some water — tap water carries little CO2.",
      controls: ["changeWater"] },
  ],
  nitrate: [
    { text: "Change some water.", controls: ["changeWater"] },
    { text: "Change some water.", controls: ["changeWater"] },
  ],
  ammonia: [
    { text: "Change some water.", controls: ["changeWater"] },
    { text: "Change some water; a seasoned filter breaks it down.",
      controls: ["changeWater", "cleanFilter"] },
  ],
  chlorine: [
    { text: "Add Chlorine Remover (Keeping tab), or let it gas off.",
      meds: ["Chlorine Remover"], controls: ["addMedicine"] },
    { text: "Add Chlorine Remover (Keeping tab), or let it gas off.",
      meds: ["Chlorine Remover"], controls: ["addMedicine"] },
  ],
  mineral: [
    { text: "Change some water — tap water carries minerals.",
      controls: ["changeWater"] },
    { text: "Add Hardness Minus (Keeping tab) or change some water.",
      meds: ["Hardness Minus"], controls: ["addMedicine", "changeWater"] },
  ],
};

/** "The water is too cold for Dizzy (18.0 °C). Raise the heater…" — past
 * the survivable edge (pct >= 100) the hint says so, and every hint ends
 * with what the owner can actually do about it. */
export function outOfBandHint(o: OutOfBand): string {
  const adj = OUTSIDE_ADJ[o.key]?.[o.low ? 0 : 1] ?? o.key;
  const v = o.key === "pH" ? o.value.toFixed(2) : o.value.toFixed(1);
  const unit = o.key === "pH" ? "" : OUTSIDE_UNIT[o.key] ?? " mg/L";
  const action = OUTSIDE_ACTIONS[o.key]?.[o.low ? 0 : 1] ??
    { text: "Nothing in the tank's controls changes this directly." };
  const ideal = o.idealTemp ? `, ideal ${o.idealTemp.join("–")} °C` : "";
  return `The water is too ${adj} for ${o.name} (${v}${unit}${ideal})` +
    (o.pct >= 100 ? " — past what it can survive." : ".") + " " +
    action.text;
}

/** A paste-ready one-glance summary — the window's rows, compressed
 * to a few lines of plain text. */
export function summaryText(st: TankStats): string {
  const fish = `${st.fishCount} fish` +
    (st.sick.length ? `, ${st.sick.length} sick` : "") +
    (st.dead ? `, ${st.dead} dead` : "") +
    (st.seeking ? `, ${st.seeking} seeking food` : "") +
    (st.startled ? `, ${st.startled} startled` : "");
  const hunger = st.avgHunger === null ? "no hunger data"
    : `avg hunger ${Math.round(st.avgHunger * 100)}%`;
  const food = st.food
    ? `${st.food} pellet${st.food > 1 ? "s" : ""}` +
      (st.foodSettled ? `, ${st.foodSettled} rotting` : "")
    : "none";
  const lines = [
    `Tank Stats — ${fish}; water ${Math.round(st.waterPct)}%; ${hunger}; ` +
      `up ${uptime(st.uptimeMin)}`,
    `Hungriest: ${hungriestLabel(st)}`,
    `Food: ${food} · Light: ${st.lightLabel}`,
  ];
  if (st.advice.length) lines.push(`Care: ${st.advice.join(" · ")}`);
  return lines.join("\n");
}

/** "2d 1h" / "1h 23m" / "45m" — matches the panel overview's format. */
export function uptime(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  if (minutes >= 24 * 60)
    return `${Math.floor(minutes / 1440)}d ` +
      `${Math.floor(minutes % 1440 / 60)}h`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** Highest tank-age anniversary reached, if any: the Fish Diary. Tank
 * time only advances while the tank page is visible, so these are
 * quiet anniversaries, not alarms. */
export function milestone(minutes: number): string | null {
  if (minutes >= 30 * 24 * 60)
    return "One month or more of tank time: veteran waters.";
  if (minutes >= 7 * 24 * 60)
    return "One week of tank time: an established tank.";
  if (minutes >= 24 * 60)
    return "One full day of tank time: the fish know the routine.";
  if (minutes >= 60)
    return "First hour of tank time: the tank is running.";
  return null;
}

/** The four hunger bands, least to most urgent. */
export type HungerBand = "full" | "peckish" | "hungry" | "starving";

/** Compact hunger label — same bands as the overview's. A non-finite
 * reading (a malformed bus frame) reports as full rather than
 * alarming the sort and the status text with "starving". */
export function hungerLabel(h: number): HungerBand {
  if (!Number.isFinite(h)) return "full";
  // "peckish" means the fish is looking for food.
  if (h < HUNGER_SEEK) return "full";
  if (h < 0.66) return "peckish";
  if (h < HUNGER_STARVING) return "hungry";
  return "starving";
}

/** Hungriest cell text — blank when nobody is even peckish, so a
 * well-fed tank doesn't read like an alarm under "Hungriest". */
export function hungriestLabel(st: TankStats): string {
  return st.hungriest && st.hungriest.hunger >= HUNGER_SEEK
    ? `${st.hungriest.name} — ${hungerLabel(st.hungriest.hunger)}`
    : "—";
}

/** Trend arrow from a pair of samples, oldest-first; |delta| below
 * the dead zone reads as steady. */
export function trend(prev: number | null, cur: number,
                      deadZone = 0.02): string {
  if (prev === null || !Number.isFinite(prev) ||
      !Number.isFinite(cur)) return "→";
  const d = cur - prev;
  if (Math.abs(d) < deadZone) return "→";
  return d > 0 ? "↑" : "↓";
}

/** Sparkline size in pixels, and the time one column covers: 44
 * columns of 2 s span the ~90 s history the trend arrows use. */
export const SPARK_W = 44;
export const SPARK_H = 14;
export const SPARK_SLOT_MS = 2_000;

/** One value per sparkline column, oldest on the left: the latest
 * sample by the end of the column's time slot, held until the next.
 * Columns are time, not pushes: every open client window adds pushes,
 * so a column per push stretched and squeezed with the window count.
 * undefined is before the first sample, null a missing one. */
export function sparkColumns(
    series: readonly { t: number; v: number | null }[],
    now: number): (number | null | undefined)[] {
  const start = now - SPARK_W * SPARK_SLOT_MS;
  const cols: (number | null | undefined)[] = [];
  let j = 0;
  let cur: number | null | undefined;
  for (let i = 0; i < SPARK_W; i++) {
    const end = start + (i + 1) * SPARK_SLOT_MS;
    while (j < series.length && series[j]!.t <= end) cur = series[j++]!.v;
    cols.push(cur);
  }
  return cols;
}

/** The canvas row for a 0..1 value, in rows 1..SPARK_H-2: row 0 sits
 * under the frame's 1 px border, where a full-scale line vanished. */
export function sparkRow(v: number): number {
  return 1 + Math.round((1 - Math.min(1, Math.max(0, v))) * (SPARK_H - 3));
}

/** The tab a Tank Stats window reopens on: the saved tab id's index,
 * or the first tab when nothing was saved or the saved tab is gone. */
export function tabIndex(ids: readonly string[], saved: string | null): number {
  return saved === null ? 0 : Math.max(0, ids.indexOf(saved));
}
