/**
 * The Sit Report (W-18): when someone opens the tank after more than a
 * day away, one small Mac OS 8 window tells what the catch-up did — in
 * the voice of a neighbour who looked after the fish. Every line is
 * built from recorded facts (main.ts collects them during the launch's
 * catch-up window and reads the live state); nothing is invented, and
 * where the catch-up records nothing, the report says so instead of
 * filling the silence. Several wordings per kind, chosen by the
 * caller's seeded rand, so a pinned ?seed= replays the same report.
 *
 * The texts were written to be read aloud: short sentences, no
 * dashboard words ("alert", "status", "warning"), no exclamation marks.
 */

export interface SitEvent {
  kind: "born" | "sick" | "died" | "recovered";
  /** The fish's display name (its name, else species, else "A fish"). */
  name: string;
  /** Species for a birth, disease for sickness or recovery, cause of
   *  death — the recorded detail, never a guess. */
  detail: string;
}

export interface SitWater {
  chlorine: number; ammonia: number; nitrate: number;
  filterDirt: number;
  /** 0 = saturated with oxygen … 1 = none. */
  oxygenDeficit: number;
  temp: number; heaterTarget: number;
}

export interface SitFacts {
  /** Wall-clock ms between the save and this launch. */
  awayMs: number;
  /** Paused at launch: the catch-up never ran, time stood still. */
  paused: boolean;
  /** Catch-up events, in the order they were recorded. */
  events: SitEvent[];
  /** Tank minutes that passed during the absence (Aquarium speed
   *  included), null when the save predates the aquarium model. */
  agedMinutes: number | null;
  /** Whether any fish were in the tank at the save. */
  hadRoster: boolean;
  feederOn: boolean;
  /** Live fish begging now. */
  begging: number;
  liveCount: number;
  water: SitWater | null;
}

/** "More than a day": the report stays away after short absences. */
export const SIT_MIN_AWAY_MS = 24 * 60 * 60 * 1000;

export function sitDue(awayMs: number, hadRoster: boolean): boolean {
  return hadRoster && Number.isFinite(awayMs) && awayMs > SIT_MIN_AWAY_MS;
}

/** The machine's screen must be at least this large for the report to
 * sit on it. Measured with the longest report (a greeting, two events,
 * a more-line, aging, feeder and water — about 330 characters): it
 * needs a 340x196 alert; the 1000x760 window's screen (421x263) holds
 * that, the phone's (286x179) and the 340x330 window's (176x110) do
 * not — there the report takes the whole viewport instead, where it
 * is never cut off. */
export const SIT_SCREEN_MIN_W = 400;
export const SIT_SCREEN_MIN_H = 240;

export function sitFitsScreen(width: number, height: number): boolean {
  return width >= SIT_SCREEN_MIN_W && height >= SIT_SCREEN_MIN_H;
}

/** "a day", "2 days", … "a month", "a year" — floored, so a 25-hour
 *  absence reads "a day" and a 400-day one reads "a year". */
function awayDays(ms: number): string {
  const d = Math.max(1, Math.floor(ms / 86400000));
  if (d >= 365) {
    const y = Math.floor(d / 365);
    return y === 1 ? "a year" : `${y} years`;
  }
  if (d >= 60) {
    const mo = Math.floor(d / 30);
    return mo === 1 ? "a month" : `${mo} months`;
  }
  return d === 1 ? "a day" : `${d} days`;
}

/** The same for a measured tank-time delta; null under a day. Floored
 * like awayDays, so the greeting and the aging line agree. */
function agedDays(minutes: number): string | null {
  const d = Math.floor(minutes / 1440);
  if (d < 1) return null;
  if (d >= 365) {
    const y = Math.floor(d / 365);
    return y === 1 ? "a year" : `${y} years`;
  }
  if (d >= 60) {
    const mo = Math.floor(d / 30);
    return mo === 1 ? "a month" : `${mo} months`;
  }
  return d === 1 ? "a day" : `${d} days`;
}

/** Lower-case the first letter: causes are recorded with a capital
 * (they head lines elsewhere) but sit mid-sentence here — "Old age"
 * reads "old age", and the tokens inside ("pH", "CO2") keep their
 * capitals. Diseases and species stay as recorded: they are proper
 * names ("White Spot", "Chilodonella") and read correctly capitalised.
 */
function lowerFirst(s: string): string {
  return s.length ? s[0]!.toLowerCase() + s.slice(1) : s;
}

/** A name mid-sentence: the anonymous fallback "A fish" reads "a fish"
 * there; real names and species keep their capitals. */
function midName(name: string): string {
  return name.startsWith("A ") ? "a " + name.slice(2) : name;
}

/** One wording per call, by the seeded rand. */
function pick(rand: () => number, variants: readonly string[]): string {
  const i = Math.floor(rand() * variants.length);
  return variants[Math.min(variants.length - 1, Math.max(0, i))]!;
}

/** The same for wording functions that take arguments. */
function pickFn<A extends unknown[]>(rand: () => number,
                                      variants: readonly ((...a: A) => string)[]
): (...a: A) => string {
  const i = Math.floor(rand() * variants.length);
  return variants[Math.min(variants.length - 1, Math.max(0, i))]!;
}

// ---- the texts -----------------------------------------------------------
// Read aloud before being kept; anything that sounded like a machine
// was thrown away.

const GREET = [
  (d: string) => `While you were away — ${d} — I looked in on the tank.`,
  (d: string) => `I kept an eye on things for ${d}.`,
  (d: string) => `I've been minding the tank for ${d}.`,
];

const BORN = [
  (species: string) => `A fry was born — ${species}.`,
  (species: string) => `${species} has a new fry.`,
  (species: string) => `One newborn fry: ${species}.`,
];

const SICK = [
  (name: string, disease: string) => `${name} fell ill with ${disease}.`,
  (name: string, disease: string) => `${name} came down with ${disease}.`,
  (name: string, disease: string) =>
    `${name} is under the weather — ${disease}.`,
];

const DIED = [
  (name: string, cause: string) => `${name} died — ${cause}.`,
  (name: string, cause: string) => `We lost ${midName(name)} — ${cause}.`,
  (name: string, cause: string) => `${name} didn't make it — ${cause}.`,
];

const RECOVERED = [
  (name: string, disease: string) => `${name} pulled through ${disease}.`,
  (name: string, disease: string) => `${name} recovered from ${disease}.`,
];

const AGED = [
  (d: string) => `Everyone who was here grew ${d} older.`,
  (d: string) => `The old guard is ${d} older.`,
  (d: string) => `All the old fish grew ${d} older.`,
];

const PAUSED = [
  "The tank was paused, so time stood still while you were away.",
  "Paused — nothing aged while you were gone.",
];

// The feeder cannot run while the tank is closed; the lines say so
// rather than pretend it kept up.
const FEEDER_ON_BEGGING = [
  "The feeder never ran — the tank was closed — and they're begging now.",
  "The feeder can't run in a closed tank, and they're hungry now.",
];
const FEEDER_ON_CONTENT = [
  "The feeder never ran (the tank was closed), but nobody is hungry.",
  "No meals dropped — the tank was closed — but everyone is content.",
];
const FEEDER_OFF_BEGGING = [
  "No feeder was set, and they're begging now.",
  "Nobody dropped any food, and they're hungry.",
];
const FEEDER_OFF_CONTENT = [
  "No feeder was set, but everyone is content all the same.",
  "No food went in, and nobody seems to mind.",
];

// What the water needs now, most urgent first; the thresholds mirror
// statsmodel's advice so both tell the same story.
const WATER_CHLORINE = [
  "There's chlorine in the water — it wants treating.",
  "Chlorine in the water — it wants a remover.",
];
const WATER_AMMONIA = [
  "Ammonia is building up — the water wants a change.",
  "The ammonia is rising; a water change would help.",
];
const WATER_NITRATE = [
  "Nitrate is high — a water change would do them good.",
  "The nitrate has crept up; fresh water would help.",
];
const WATER_FILTER = [
  "The filter is clogging — it wants a clean.",
  "The filter could use a clean when you have a minute.",
];
const WATER_OXYGEN = [
  "The oxygen is low — the water could use more air.",
  "The fish could use more oxygen in the water.",
];
const WATER_TEMP = [
  "The water is still catching up to the heater's setting.",
  "The heater is still bringing the water to its setting.",
];
const WATER_WELL = [
  "The water is in good shape.",
  "The water seems just fine.",
];

function eventLine(e: SitEvent, rand: () => number): string {
  // A cause sits mid-sentence and reads lower-case; a disease or a
  // species is a proper name and keeps its capitals.
  const detail = e.kind === "died" ? lowerFirst(e.detail) : e.detail;
  switch (e.kind) {
    case "died": return pickFn(rand, DIED)(e.name, detail);
    case "sick": return pickFn(rand, SICK)(e.name, detail);
    case "born": return pickFn(rand, BORN)(detail);
    case "recovered": return pickFn(rand, RECOVERED)(e.name, detail);
  }
}

function feederLine(f: SitFacts, rand: () => number): string | null {
  if (f.liveCount === 0) return null; // no one left to feed
  // After a death, only report a need (begging), never contentment —
  // "everyone is content" reads as cheerful right after "We lost Bubbles".
  const hasDeath = f.events.some((e) => e.kind === "died");
  if (hasDeath && f.begging === 0) return null;
  const table = f.feederOn
    ? (f.begging > 0 ? FEEDER_ON_BEGGING : FEEDER_ON_CONTENT)
    : (f.begging > 0 ? FEEDER_OFF_BEGGING : FEEDER_OFF_CONTENT);
  return pick(rand, table);
}

function waterLine(w: SitWater | null, rand: () => number,
                   hasDeath: boolean): string | null {
  if (!w) return null;
  if (w.chlorine > 0.1) return pick(rand, WATER_CHLORINE);
  if (w.ammonia > 1) return pick(rand, WATER_AMMONIA);
  if (w.nitrate > 20) return pick(rand, WATER_NITRATE);
  if (w.filterDirt > 80) return pick(rand, WATER_FILTER);
  if (w.oxygenDeficit > 0.5) return pick(rand, WATER_OXYGEN);
  if (Math.abs(w.temp - w.heaterTarget) >= 0.5) return pick(rand, WATER_TEMP);
  // After a death, don't say the water is fine — it reads as cheerful
  // right after "Bubbles didn't make it".
  if (hasDeath) return null;
  return pick(rand, WATER_WELL);
}

/** The report's lines, in reading order. Deaths lead the event block — 
 *  they matter most — then sickness, births, recoveries; the block is
 *  capped so the window stays short. */
export function sitReportLines(f: SitFacts, rand: () => number): string[] {
  const out: string[] = [];
  const hasDeath = f.events.some((e) => e.kind === "died");
  if (f.paused) {
    out.push(pick(rand, PAUSED));
    const w = waterLine(f.water, rand, hasDeath);
    if (w) out.push(w);
    return out;
  }
  out.push(pickFn(rand, GREET)(awayDays(f.awayMs)));
  const rank = { died: 0, sick: 1, born: 2, recovered: 3 } as const;
  const lines = [...f.events]
    .sort((a, b) => rank[a.kind] - rank[b.kind])
    .map((e) => eventLine(e, rand));
  const shown = lines.slice(0, 2);
  out.push(...shown);
  if (lines.length > shown.length)
    out.push(`…and ${lines.length - shown.length} more.`);
  // After a death, skip the aging line — "everyone grew 3 days older"
  // reads as cheerful right after "We lost Bubbles".
  if (!hasDeath && f.agedMinutes != null && f.hadRoster && f.liveCount > 0) {
    const d = agedDays(f.agedMinutes);
    if (d) out.push(pickFn(rand, AGED)(d));
  }
  const feeder = feederLine(f, rand);
  if (feeder) out.push(feeder);
  const water = waterLine(f.water, rand, hasDeath);
  if (water) out.push(water);
  return out;
}
