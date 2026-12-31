import { makeRng } from "./rng.js";
import { FISH_CAP, HUNGER_SEEK, QUALITY_SEEK, SPAWN_HUNGER }
  from "./tuning.js";
import { demoLight, DUSK_LIGHT, MINUTES_PER_DAY } from "./light.js";
import { Aquarium } from "./aquarium/aquarium.js";
import type { Resident } from "./aquarium/aquarium.js";
import { hungerOf, newLife, randInt, rescaleStomach, stomachSize, vigorOf }
  from "./aquarium/life.js";
import type { FishLife } from "./aquarium/life.js";
import { DEFAULT_CARE } from "./data/species.js";
import type { SpeciesCare } from "./data/species.js";
import type { Cover } from "./depth.js";

export interface Tank {
  width: number;
  height: number;
}

export type FishState =
  "drift" | "seek" | "startle" | "turn" | "sleep" | "dead";

export interface Fish {
  /** Stable identity — overview display and removal target. */
  id: number;
  /** Add-on/pack this fish came from; "" for starter fish. */
  species: string;
  /** The name its owner gave it; absent, it goes by its species. A
   * fry is born unnamed. */
  name?: string;
  /** Install URL of the add-on that spawned this fish — the precise
   * identity when two packs share a species name. */
  pack?: string;
  /** The pack entry (zip member) inside `pack` this fish came from —
   * set for multi-entry add-ons so each fish rebinds to its own blob's
   * sheet after relaunch instead of the last entry's. */
  entry?: string;
  /** Renderer sheet index; undefined = no sheet bound. */
  sheetIdx?: number;
  x: number;
  y: number;
  /** facing: +1 right, -1 left. Only a roll (turn) or a startle changes
   * it; steering keeps `heading` on the facing side. */
  facing: 1 | -1;
  /**
   * Swim heading in radians (screen coords: 0 = right, +y is down).
   * The original drives fish by a continuous heading; ours does too.
   */
  heading: number;
  /** Ticks since the current movement decision began (stroke phase). */
  phase: number;
  /** Strokes spent on the current destination beyond the first. */
  strokes: number;
  /** Tick at which the brake latched; -1 while still accelerating. */
  latch: number;
  /** Speed the fish carried when the brake latched. */
  peak: number;
  /** Cruise speed ceiling, px/tick. */
  cruise: number;
  /** pixels per tick — the stroke-pulse output */
  speed: number;
  /** vertical velocity, kept in sync with heading·speed */
  vy: number;
  /** Wander destination. */
  tx: number;
  ty: number;
  /** Roll direction around the pose ring during a turn (+1/−1). */
  turnDir: 1 | -1;
  /** Facing the fish entered the turn with — the roll's start pose. */
  turnFrom: 1 | -1;
  /** Preferred depth band the fish wanders around. */
  bandY: number;
  /** Distance from the back glass, 0 (back) to 1 (front): where the
   * fish sorts among the decor. `tz` is where it is heading. */
  z: number;
  tz: number;
  /** Ticks left hovering before the next leg (runtime only). */
  hover: number;
  /** Ticks left hiding behind `hideIn` after a scare (runtime only). */
  hideTicks: number;
  hideIn?: Cover;
  /** Render scale — juveniles spawn small, meals grow toward adult. */
  scale: number;
  /** 0 = full, 1 = starving: how empty the stomach is. The life model
   * (core/aquarium) keeps it in step with `life`. */
  hunger: number;
  /** Sex, derived from the id when the fish is created — not a rand
   * draw, so seeded replays and a save/reload keep the same sex. The
   * original breeds male/female pairs only. */
  sex?: "male" | "female";
  /** A conceived pregnancy: when it started (aquarium minutes) and the
   * father's id. The fry arrives once GESTATION_MINUTES have passed. */
  pregnant?: { since: number; father: number };
  /** The parents' ids as [mother, father], on a fry born in the tank. */
  parents?: [number, number];
  /** Health, age, sickness: the original's physiology. Created with the
   * fish when not given. */
  life?: FishLife;
  /** A dead fish's drift (the original's dying animation): it rises
   * belly-up, floats for `deadTicks`, sinks, and rests on the gravel. */
  corpse?: "rise" | "float" | "sink" | "rest";
  deadTicks?: number;
  state: FishState;
  stateTicks: number;
  /** Ticks the current startle lasts; weak scares are brief flinches. */
  startleLen: number;
  /** Hops this panic wave has traveled from the tapped fish — caps
   * how far a startle cascade can spread. */
  panicHops: number;
  /** Half the drawn sprite's width and height at growth scale 1,
   * reported by the renderer once a sheet binds (runtime only, never
   * saved); the sim scales them by `scale`. Big adults keep their
   * bodies inside the glass by these; unset means a sprite small
   * enough for the fixed margins. */
  halfW?: number;
  halfH?: number;
}

/** Lifecycle transitions queued for the renderer/audio to react to;
 * the caller drains the array each tick. */
export interface SimEvent {
  type: "sick" | "dead" | "birth" | "golden";
  fish: Fish;
}

export interface Food {
  x: number;
  y: number;
  eaten: boolean;
  /** ticks spent rotting on the gravel; then it breaks up into the water */
  settled: number;
  /** the rare golden pellet — a meal worth a victory roll */
  golden?: boolean;
}

export interface Bubble {
  x: number;
  y: number;
}

export const MARGIN = 16;
/** Top of the water; food enters a couple of pixels below it. */
export const SURFACE = 10;
/** Y where a dropped pellet appears (see dropFood). */
export const FOOD_ENTRY_Y = SURFACE + 2;
export const BOTTOM_PAD = 12;
/** Share of a big sprite's half-extent kept inside the glass; the rest
 * may pass behind the frame, the way fish reach a real tank's edge. */
const EDGE_KEEP = 0.8;

/** One fish's place in a Clean Up grid. */
export interface Slot {
  x: number;
  y: number;
}


/** The place `i` of `n` fish in a Clean Up grid: rows of
 * Sim.FORMATION_COLUMNS, evenly spread across the tank's width and
 * down its usable depth, so no two fish share a spot however many
 * there are. A part-full last row is centred, the way the Finder
 * centres a short row of icons. Pure, so the layout can be checked
 * without a sim.
 *
 *   n = 14, columns 6
 *     row 0:  0  1  2  3  4  5      top of the band
 *     row 1:  6  7  8  9 10 11      middle
 *     row 2:       12 13            centred under the row above
 */
export function gridSlot(i: number, n: number, tank: Tank): Slot {
  const cols = Math.max(1, Sim.FORMATION_COLUMNS);
  // A count that is not a usable number still has to yield a place:
  // this is called from cleanUp with a roster length, but a NaN must
  // not turn every fish's destination into NaN and strand the tank.
  const count = Number.isFinite(n) ? Math.max(1, Math.floor(n)) : 1;
  // The index is clamped for the same reason. Left alone, one past the
  // roster gives a row with no seats in it, and x becomes Infinity.
  const k = Math.min(Math.max(0,
    Number.isFinite(i) ? Math.floor(i) : 0), count - 1);
  const row = Math.floor(k / cols);
  const rows = Math.ceil(count / cols);
  // How many slots the fish's own row holds, so a short row centres.
  const inRow = Math.min(cols, count - row * cols);
  const col = k - row * cols;
  const x = tank.width * (col + 0.5) / inRow;
  // One row sits at the band's top, the last at its bottom, and any
  // rows between spread evenly across the band.
  const t = rows < 2 ? 0.5 : row / (rows - 1);
  const y = tank.height * (Sim.FORMATION_TOP +
    (Sim.FORMATION_BOTTOM - Sim.FORMATION_TOP) * t);
  return { x, y };
}

/** Smallest signed angle delta, wrapped to [−π, π). */
export function wrapAngle(d: number): number {
  return ((d + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) -
    Math.PI;
}
/** Past this hunger a fish that isn't looking for food still takes a
 * pellet that drifts within NOTICE_DIST of it. */
const HUNGER_SNACK = 0.1;
const NOTICE_DIST = 24;
const EAT_DIST = 6;
const FOOD_SINK = 0.35;
/** One pellet in fifty drops gold — a meal worth a victory roll. */
const GOLDEN_ODDS = 1 / 50;
/** Ticks a settled pellet takes to dissolve away (~45 s at 30 tps). */
export const FOOD_ROT_TICKS = 30 * 45;
/** Food units in a pellet. A fish's stomach holds 0.2 × its weight
 * (about its sprite size in px): a pellet nearly fills a small fish,
 * a big one takes a few. */
export const PELLET_UNITS = 3;
/** Weight of a fish whose sprite size isn't known yet. */
const DEFAULT_WEIGHT = 20;
/** Dissolved organics (mg/L) at which the water reads fully fouled:
 * uneaten food clouds it until the filter traps it. */
const MURK_ORGANICS = 5;
/** Corpse drift, px/tick: rising belly-up, then sinking. */
const CORPSE_RISE = 0.25;
const CORPSE_SINK = 0.5;
/** Longest a body floats at the surface before sinking, ticks (the
 * original: random(0x7fff) frames). */
const CORPSE_FLOAT_MAX = 0x7fff;
/** Sick fish keep to the bottom fifth of their range. */
const SICK_DEPTH = 0.8;
/** Uneaten pellets the tank holds before dropFood refuses: past it a
 * feed only adds waste. Sustained cap-bound overfeeding does cloud the
 * water, but over days, not minutes — the organics model, not a direct
 * quality drain, is what fouls it. */
export const MAX_UNEATEN = 6;
/** Below this water quality fish start gasping: wander targets pull
 * toward the surface, all the way to just under it at quality 0. */
const GASP_QUALITY = 0.45;
const STARTLE_RADIUS = 48;
/** Length of a full-strength startle; weaker ones last down to half. */
const STARTLE_TICKS = 30;
/** Dart speed cap, px/tick: what a point-blank tap produces. The
 * original only redirects a scared fish (Calc_Scat_Dest) onto a fresh
 * swim ramp, so the dart stays close to a brisk cruise. */
const STARTLE_MAX_SPEED = 2;
/** Speed a scare adds over cruise at full strength. */
const STARTLE_BOOST = 0.5;
/** Speed kept when a startled fish bounces off a side wall. */
const STARTLE_BOUNCE = 0.6;
/** Reactions weaker than this read as frozen fish — trims the
 * effective radius to ~95% of STARTLE_RADIUS (taps) and ~90% of
 * PROP_RADIUS (propagated panic, whose strength is halved first). */
const MIN_STARTLE_STRENGTH = 0.05;
/** How close a darting fish must pass to startle a neighbor. */
const PROP_RADIUS = 32;
/** Hops a panic wave may travel from the fish that was tapped: the
 * original scatters only the fish near the click, so a darting fish
 * spooks its close neighbors and no further. */
const MAX_PANIC_HOPS = 1;
/**
 * Movement budget per stroke. The original steps its fish at most 10
 * times a second (the Windows engine; 6.7 on the Mac) and gives each
 * leg 64 steps (Init_Swim) before it re-aims at the same destination:
 * ~6.4 s, 192 of our 30 tps ticks.
 */
const MOVE_TICKS = 192;
/**
 * Extra strokes a fish may spend on a far destination before picking a
 * new one. The original re-aims at the same destination until it
 * arrives (Go_To_Dest); the cap only frees a fish that can't get there.
 */
const MAX_STROKES = 8;
/** Stroke ramp divisor: speed = cruise·(phase+1)²/900 while
 * accelerating, so a fish takes a second to reach cruise (the
 * original: 5 to 100 steps by the fish's character, 0.5 to 10 s). */
const RAMP_DIV = 900;
/** Per-tick speed kept while a new stroke's ramp is still below it:
 * the fish glides into the next stroke instead of stopping dead. */
const GLIDE = 0.93;
/** Brake decay divisor: speed = peak − (phase−latch)²·peak/500, a stop
 * in ~22 ticks (the original brakes at 1.6× its acceleration). */
const BRAKE_DIV = 500;
/** Approach radius around the destination where the brake latches. */
const BRAKE_DIST = 24;
/** Heading steer rate, rad/tick — a 180° reversal takes ~19 ticks. */
const TURN_RATE = Math.PI / 20;
/** Steepest heading off the facing axis (105 degrees): a little past
 * straight up or down, so a fish can close on a pellet it is just
 * overshooting without rolling. Anything steeper needs a roll. */
const MAX_PITCH = Math.PI * 7 / 12;
/** Steepest a wandering fish aims (35 degrees): the original swims
 * mostly level, limiting climbs and dives by a per-species angle. Only
 * a fish going for food pitches steeper. */
const WANDER_PITCH = Math.PI * 35 / 180;
/** How far a wander leg reaches, in body lengths across and px up or
 * down: the original picks x within ±5 body widths (Calc_New_Dest) and
 * y within ±80 of its 480 px (Get_Dest_In_Area), so fish potter about
 * locally instead of crossing the tank on every leg. */
const REACH_BODIES = 5;
const REACH_Y = 34;
/** Body length of a fish whose sprite size isn't known yet, px. */
const DEFAULT_BODY = 20;
/** On arriving, the chance a fish hovers before its next leg, and for
 * how long: the original idles 40% of the times it doesn't swim on
 * (Init_Idle), for 6 to 63 steps (0.6 to 6.3 s). */
const HOVER_ODDS = 0.3;
const HOVER_TICKS_MIN = 18;
const HOVER_TICKS_RANGE = 171;
/** How long a fish holds its place in a Clean Up (about 3 s), long
 * enough that it does not visibly shuffle between strokes. */
const FORMATION_HOLD_TICKS = 90;
/** Speed ceiling multiplier while a fish is on its way to its place.
 * A fish in a hurry, not a different fish: the braking, the roll and
 * the arrival are the ordinary ones. */
const FORMATION_SPEED = 2.2;
/** How often a fish reconsiders its destination during a Clean Up.
 * The ordinary wander only looks at a new destination every
 * MOVE_TICKS (192 — six seconds), which is far longer than a roll
 * call: a fish whose place lay behind it would swim the wrong way for
 * the whole formation and never roll round. This is the cadence that
 * lets maybeTurn() turn it promptly. */
const FORMATION_DECIDE_TICKS = 24;

/** Prints the glass keeps of where fish settled, oldest first. Runtime
 *  state only — never saved, so every visit to the tank starts with
 *  clean glass and accumulates a history while it is open. */
export interface RestPrint {
  x: number;
  y: number;
  /** Sequence number of the rest: a stable identity, so a print keeps
   *  its exact shape however the list shifts around it. */
  n: number;
}
/** How many prints the glass holds; beyond it the oldest fade out, so
 *  a tank left open for days does not build an unbounded list. */
export const REST_PRINTS_MAX = 256;

/** Record a rest on the glass at (x, y), dropping the oldest print at
 *  the cap. Pure list handling, so the renderer (web/water.ts) and
 *  the tests read the same rule. */
export function pushRestPrint(prints: RestPrint[], x: number, y: number,
                              n: number, cap = REST_PRINTS_MAX): void {
  prints.push({ x, y, n });
  if (prints.length > cap) prints.shift();
}
/** Per-tick speed kept while hovering: the fish coasts to a stop. */
const HOVER_DECAY = 0.9;
/** How far behind the fish a target may sit and still be reached by
 * pitching over rather than rolling: about the turning circle at
 * cruise, so diving onto a pellet right below never rolls. */
const TURN_SLACK = 12;
/** Extra distance, px, a hungry fish counts for a pellet behind it:
 * about what the roll to face it costs. A pellet ahead wins a near
 * tie, and once a fish has rolled toward one pellet the other is the
 * one behind it, so it commits instead of rolling back and forth. */
const ROLL_COST = 32;
/** Chance a new destination drawn behind the fish is mirrored ahead
 * of it instead: about 70% of moves carry on the way the fish faces,
 * so it rolls every few seconds rather than on most decisions. */
const AHEAD_BIAS = 0.4;
/** A mirrored target closer than this to the fish is no move at all
 * (the mirror clamped onto a wall the fish is already at), so the
 * original draw behind it stands. */
const MIRROR_MIN = 4;
/** Half-height of a fish's preferred depth band. */
export const BAND_HALF = 24;
/** Chance per decision of picking a new depth band. */
const BAND_SHIFT = 0.2;
/** Range of distances from the back glass fish wander through, and
 * the chance per decision of heading for a new one. */
const Z_MIN = 0.05;
const Z_MAX = 0.9;
const Z_SHIFT = 0.25;
/** Depth change per tick: a calm fish takes ~7 s to cross the tank
 * front to back, a scared one under a second. */
const Z_RATE = 0.004;
const Z_DART = 0.04;
/** A scared fish makes for cover within this distance, behind decor at
 * least this far from the back glass (room to get behind it). */
const HIDE_RADIUS = 120;
const HIDE_MIN_DEPTH = 0.25;
/** How far behind its cover a hiding fish tucks in. */
const HIDE_BEHIND = 0.15;
/** Ticks a fish stays hidden after the dart: 3 to 8 s. */
const HIDE_TICKS_MIN = 90;
const HIDE_TICKS_RANGE = 150;
/** Chance per decision a wander anchors on a schoolmate's
 * neighborhood instead of the open water. PR #154's longer strokes
 * dilute each anchor, so the pull is high enough to still read as a
 * school. */
const SCHOOL_PULL = 0.6;
/** Loose scatter around a schoolmate, px — grouping, not lockstep. */
const SCHOOL_RADIUS = 42;
/** Above this hunger a fish begs near the surface between meals. */
const BEG_HUNGER = 0.75;
/** The hovered pointer is noticed inside this radius. */
export const NOTICE_RADIUS = 80;
/** How many calm fish may gather at the pointer at once — the
 * original let a small crowd press the glass; a hard cap keeps a
 * full tank from emptying onto the cursor. */
const NOTICE_CAP = 4;
/** Extra standoff per watcher rank so a gathered crowd fans out
 * instead of stacking on one point. */
const NOTICE_STAGGER = 10;
/** Smallest half-size of a fish's pick box, in tank px (fishAt). */
const HIT_MIN = 8;
/** This close to the pointer a noticed fish just hovers nearby. */
const NOTICE_STANDOFF = 16;
/**
 * Roll duration. The original's turn steps half its 8-pose ring, a
 * pose per step (Init_Turn): 4 steps, 0.4 s at 10 steps a second.
 */
export const TURN_TICKS = 12;
/** Juveniles spawn at 0.70–0.95 of adult size. Adult (1) is the art
 * scale the renderer draws a species at, so growth never makes a fish
 * bigger than its own art. */
const SPAWN_SCALE_MIN = 0.7;
const SPAWN_SCALE_RANGE = 0.25;
/** Each meal closes this share of the gap to adult size — asymptotic:
 * ~90% of the way after ~37 meals. */
const GROWTH = 0.06;
const MAX_SCALE = 1;
const BUBBLE_CHANCE = 0.004;
/** Per tick, the chance a sick fish sneezes: about once every 20 s at
 * 30 ticks a second. */
const SNEEZE_CHANCE = 1 / 600;
/** A sneeze's backward jolt, px per tick, easing off: about 3 px. */
const SNEEZE_JOLT = [1.2, 0.9, 0.6, 0.3] as const;
/** Per tick, a bubble working loose from the gravel: one every ~8 s. */
const AMBIENT_BUBBLE = 0.004;
/** How far a bubble rises per tick. */
export const BUBBLE_RISE = 0.8;
/** One full day/night cycle in ticks (~13 min at 30 tps). */
export const DAY_TICKS = 24000;
/** Fish bed down below this light; wake again past the higher
 * threshold — the hysteresis keeps a fish on the dusk edge from
 * fluttering between states. Exported for the sleep test. */
export const SLEEP_LIGHT = DUSK_LIGHT;
export const WAKE_LIGHT = 0.6;
const AQUARIUM_STREAM_SALT = 0x5eed;
const PLANT_UNIT_AREA = 1000;
/** Breeding on tank time, as the original's Start_Coupling paces it:
 * once a tank day each eligible female with a mate rolls
 * BREED_ODDS in 100 to couple, and a coupling takes 50% of the time,
 * so a thriving pair has young about every 13 tank days. Breeding age
 * is the species' FsTI breedAge; the pair must be healthy (the
 * original: health at least 0.75 of its maximum) and not sick.
 * FRY_SCALE is the juvenile minimum addFish clamps to, so a newborn
 * reads visibly smaller than its parents and grows up on its meals. */
const BREED_ODDS = 15;
const CONCEIVE_ODDS = 50;
const BREED_HEALTH = 75;
const FRY_SCALE = SPAWN_SCALE_MIN;
/** How long a conception takes to deliver, in aquarium minutes. The
 * original reads this per species from the FsTI eggOutTime field, which
 * Finsical does not parse yet; one tank day is the documented
 * placeholder (neon's 1440 min) until it does. */
export const GESTATION_MINUTES = MINUTES_PER_DAY;

/** Each fish beds down this many ticks into the dark (2 to 22 s) and
 * lies in this many into the light (under 11 s), by its id: the tank
 * settles and stirs one fish at a time rather than all on one tick. */
export const BEDTIME_MIN = 60, BEDTIME_SPREAD = 600;
export const LIE_IN_MIN = 20, LIE_IN_SPREAD = 300;

/** A well-spread 32-bit hash of an integer (murmur3's finalizer), so
 * neighbouring ids get unrelated bedtimes. */
function mix32(x: number): number {
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return (x ^ (x >>> 16)) >>> 0;
}

/** Pitch off the facing axis, limited to `lim` either way. */
function clampPitch(p: number, lim = MAX_PITCH): number {
  return Math.max(-lim, Math.min(lim, p));
}

/** Fixed-step aquarium simulation. Advance with `tick()` — one step per call. */
export class Sim {
  readonly tank: Tank;
  readonly fish: Fish[] = [];
  readonly food: Food[] = [];
  readonly bubbles: Bubble[] = [];
  /** The decor as the fish see it, set by the view whenever the decor
   * changes: fish pass behind and in front of it, and hide behind it
   * when scared. */
  cover: readonly Cover[] = [];
  /** Total drawn area of the plant decor, in px² — Σ width × height
   * over every plant the view placed. Plants are what oxygenate the
   * water: this becomes the aquarium model's plant size, so a lit tank
   * with greenery gains oxygen and loses nitrate and CO₂. Set it
   * alongside `cover` (the view knows which decor are plants); the
   * aquarium owns what that area does to the water. */
  plantArea = 0;
  /** Spawn a bubble at a point — the view emits these for decor
   * (plants oxygenating); the lifecycle (rise, surface pop) is the
   * same as a gravel bubble's. */
  spawnBubble(x: number, y: number): void {
    this.bubbles.push({ x, y });
  }
  tickCount = 0;
  /** 1 = clean, 0 = foul: the worse of oxygen and clarity, from the
   * aquarium model (refreshed by advanceLife). */
  waterQuality = 1;
  /** Water, equipment, food, medicine and fish physiology. */
  aquarium: Aquarium;
  /** A fish's species needs; the host maps packs to their FsTI. */
  careOf: (f: Fish) => SpeciesCare = () => DEFAULT_CARE;
  /** Lifecycle transitions since the last drain (sound/UI hooks). */
  readonly events: SimEvent[] = [];
  /** Pointer position in tank px while the tank is hovered — the
   * nearest calm fish notices it and drifts over. null when it
   * leaves. */
  notice: { x: number; y: number } | null = null;
  /** The senior calm fish watching the pointer — the first of up to
   * NOTICE_CAP watchers to join, kept while it stays in range.
   * Read-only view: tick() owns the picks. */
  get noticeFish(): Fish | null { return this._noticeFish[0] ?? null; }
  /** The watchers in join order — up to NOTICE_CAP calm fish gather
   * at the pointer, each holding its rank so the crowd fans out. */
  private _noticeFish: Fish[] = [];

  /** The same condition decide() uses to send a fish begging at the
   * surface: starving, and water clean enough to keep an appetite. */
  isBegging(f: Fish): boolean {
    // A starved corpse keeps its last hunger — it is not begging.
    return f.state !== "dead" && f.hunger > BEG_HUNGER &&
      this.waterQuality > QUALITY_SEEK;
  }

  /** True while any fish is begging — the dinner-bell predicate. */
  get anyBegging(): boolean {
    return this.fish.some((f) => this.isBegging(f));
  }
  private rand: () => number;
  /** Depth draws have their own stream, so the swim path for a seed
   * stays what it was before fish had depth. */
  private zRand: () => number;
  private nextId = 0;
  /** Where fish have settled, oldest first (runtime only): the prints
   *  the glass collects while the tank is open. */
  restPrints: RestPrint[] = [];
  private restSeq = 0;
  /** Consecutive ticks below SLEEP_LIGHT, and at or above WAKE_LIGHT.
   * Fish bed down and wake by these, each after its own delay, so a sim
   * created or restored in the dark (a timer night, the lamp saved off)
   * settles its fish over the first seconds: never on tick one, and
   * not only after the next dawn either. */
  private darkTicks = 0;
  private brightTicks = 0;

  constructor(tank: Tank, seed = 1) {
    this.tank = tank;
    this.seed = seed;
    this.rand = makeRng(seed);
    this.zRand = makeRng(seed ^ 0x2de9);
    this.aquarium = new Aquarium(makeRng(seed ^ AQUARIUM_STREAM_SALT));
  }

  /** The seed the streams derive from, so a restore can rebuild the
   * aquarium's stream the way the constructor did (see restoreAquarium). */
  private readonly seed: number;

  /** Install a saved aquarium on the sim's own seeded stream — the
   * same derivation the constructor uses — so a restored tank keeps
   * the ?seed= replay pin. Restoring on Math.random here broke it:
   * the life model's rolls (shock sickness, contagion, cures, birth
   * mutations) diverged between identical seeded launches. */
  restoreAquarium(raw: unknown): void {
    this.aquarium = Aquarium.fromJSON(raw,
                                     makeRng(this.seed ^ AQUARIUM_STREAM_SALT));
  }

  /** Advance the aquarium's clock by real seconds (at its speed) and
   * bring each fish's hunger and the water reading up to date. */
  advanceLife(realSeconds: number): void {
    const a = this.aquarium;
    a.lightOn = this.light > SLEEP_LIGHT;
    // Plant chemistry works in units of 1000 px² (Sim_Plant); the view
    // hands over raw px², so scale it here rather than at every caller.
    a.plantSize = this.plantArea / PLANT_UNIT_AREA;
    const before = a.minutes;
    const day = Math.floor(before / MINUTES_PER_DAY);
    a.advance(realSeconds, this.residents());
    this.syncLife();
    if (a.minutes === before) return;
    // A catch-up may have ended mid-day. Deliver on elapsed tank time,
    // then roll once per female even if several days passed while away.
    this.deliverFry();
    if (Math.floor(a.minutes / MINUTES_PER_DAY) > day) this.couple();
  }

  /** The fish as the aquarium model sees them. */
  residents(): Resident[] {
    return this.fish.map((f) => this.resident(f));
  }

  /** A rest by the glass leaves its print there — the tank's history
   *  for the smudges layer (Effects pane, off by default). */
  private noteRest(x: number, y: number): void {
    pushRestPrint(this.restPrints, x, y, ++this.restSeq);
  }

  private resident(f: Fish): Resident {
    return { id: f.id, life: this.lifeOf(f), care: this.careOf(f),
             weight: this.weightOf(f) };
  }

  /** The original's weight: the geometric mean of the drawn body's
   * width and height, in px. */
  private weightOf(f: Fish): number {
    return f.halfW && f.halfH
      ? Math.max(1, Math.trunc(Math.sqrt(4 * f.halfW * f.halfH) * f.scale))
      : DEFAULT_WEIGHT;
  }

  private lifeOf(f: Fish): FishLife {
    if (!f.life) {
      const care = this.careOf(f);
      // A new fish arrives young: a little before adulthood. Its
      // stomach starts as full as its hunger says, so a fish from a
      // save that predates the life model keeps its appetite.
      f.life = this.newLifeFor(f, care,
                               care.adultAge * (0.4 + this.rand() * 0.5));
    }
    return f.life;
  }

  /** A new life for `f` at `age`, its stomach sized by its weight and
   * as full as its hunger says. */
  private newLifeFor(f: Fish, care: SpeciesCare, age: number): FishLife {
    const l = newLife(this.rand, care, age);
    l.stomach = stomachSize(this.weightOf(f));
    l.ate = Math.round(l.stomach * (1 - Math.min(1, Math.max(0, f.hunger))));
    return l;
  }

  /** Fish whose sickness has already fired a "sick" event — the life
   * model carries the disease; the flag just debounces the hook. */
  private sickSeen = new WeakSet<Fish>();

  /** Sneezing fish, by the ticks of jolt they have done. Not saved: a
   * sneeze lasts a few ticks. */
  private sneezes = new WeakMap<Fish, number>();
  /** Whether `f` is jolting from a sneeze this tick. */
  sneezing(f: Fish): boolean { return this.sneezes.has(f); }

  /** Copy the life model's state onto what the swim code reads. */
  private syncLife(): void {
    for (const f of this.fish) {
      const l = this.lifeOf(f);
      if (l.dead) {
        if (f.state !== "dead") {
          this.setState(f, "dead");
          this.events.push({ type: "dead", fish: f });
          // A fish that died while the tank was out of sight (over an
          // hour of tank time ago) is found sinking to the gravel, like
          // the original's catch-up deaths; one dying now rises first.
          f.corpse ??= this.aquarium.minutes - l.dead.at > 60 ? "sink" : "rise";
        }
      } else {
        f.hunger = hungerOf(l);
        if (l.sick == null) this.sickSeen.delete(f);
        else if (!this.sickSeen.has(f)) {
          this.sickSeen.add(f);
          this.events.push({ type: "sick", fish: f });
        }
      }
    }
    const a = this.aquarium;
    const clarity = 1 - Math.min(1, a.organics() / MURK_ORGANICS);
    this.waterQuality = Math.max(0, Math.min(1 - a.oxygenDeficit(), clarity));
  }

  addFish(fish: Partial<Fish> & { x: number; y: number }): Fish;
  /** `"enforce"` refuses a spawn at FISH_CAP (returns null) — the sim
   * owns the cap so every spawn path enforces the same rule. A
   * restored roster omits it: dropping a saved pet is worse than
   * letting a hand-edited tank sit a fish over. */
  addFish(fish: Partial<Fish> & { x: number; y: number },
          cap: "enforce" | "bypass"): Fish | null;
  addFish(fish: Partial<Fish> & { x: number; y: number },
          cap: "enforce" | "bypass" = "bypass"): Fish | null {
    if (cap === "enforce" && this.fish.length >= FISH_CAP) return null;
    const f: Fish = {
      id: this.nextId, species: "",
      facing: 1, heading: 0, phase: 0, latch: -1, peak: 0, cruise: 1,
      speed: 1, vy: 0, tx: 0, ty: 0, turnDir: 1, turnFrom: 1,
      strokes: 0, bandY: 0, z: 0, tz: 0, hover: 0, hideTicks: 0, scale: 1,
      hunger: SPAWN_HUNGER,
      state: "drift", stateTicks: 0, startleLen: STARTLE_TICKS,
      panicHops: 0, ...fish,
    };
    // Steering keeps heading on the facing side. A fish given only a
    // facing, or saved mid-roll, would otherwise start swimming
    // backwards; mirror its heading round instead.
    if (Math.cos(f.heading) * f.facing < 0)
      f.heading = wrapAngle(Math.PI - f.heading);
    // A spread of {id: undefined} would poison the counter with NaN.
    if (!Number.isFinite(f.id)) f.id = this.nextId;
    // A father may have left before the tank was saved. Reserve his id
    // too, or a new fish (even his own fry) could take his place.
    this.nextId = Math.max(this.nextId, f.id + 1);
    if (f.pregnant) this.nextId = Math.max(this.nextId, f.pregnant.father + 1);
    if (f.parents) this.nextId = Math.max(this.nextId, f.parents[0] + 1,
                                        f.parents[1] + 1);
    if (f.pregnant && f.pregnant.since > this.aquarium.minutes)
      f.pregnant = { ...f.pregnant, since: this.aquarium.minutes };
    // Sex comes from the id, not the rand stream: a restored fish from
    // a save that predates sex gets the same one it would have rolled,
    // and seeded runs elsewhere don't shift.
    if (f.sex !== "male" && f.sex !== "female")
      f.sex = mix32(f.id + 1) & 1 ? "female" : "male";
    // Each target field defaults on its own: a caller giving only tx
    // must not leave ty at the 0 default (the surface).
    if (!Number.isFinite(fish.tx)) f.tx = f.x;
    if (!Number.isFinite(fish.ty)) f.ty = f.y;
    if (!Number.isFinite(fish.bandY)) f.bandY = f.y;
    if (!Number.isFinite(fish.z) || f.z < 0 || f.z > 1)
      f.z = Z_MIN + this.zRand() * (Z_MAX - Z_MIN);
    if (!Number.isFinite(fish.tz) || f.tz < 0 || f.tz > 1) f.tz = f.z;
    // Saved/restored fish keep their size; new fish spawn as juveniles
    // of varying size so a school doesn't read as clones.
    if (fish.scale === undefined)
      f.scale = SPAWN_SCALE_MIN + this.rand() * SPAWN_SCALE_RANGE;
    else if (!Number.isFinite(f.scale) || f.scale <= 0)
      f.scale = 1; // 0/NaN/negative from a bad save mustn't render invisible
    else
      // Bad saves shouldn't render invisible or dwarf the tank.
      f.scale = Math.min(Math.max(f.scale, SPAWN_SCALE_MIN), MAX_SCALE);
    // Restoring an existing illness is not a new onset. syncLife clears
    // this flag on recovery so a relapse can still sound the warning.
    if (f.life?.sick) this.sickSeen.add(f);
    this.fish.push(f);
    return f;
  }

  /** Remove a fish by id (tank overview). Returns false if not found. */
  removeFish(id: number): boolean {
    const i = this.fish.findIndex((f) => f.id === id);
    if (i < 0) return false;
    this.fish.splice(i, 1);
    this.formation?.slots.delete(id);
    return true;
  }

  /** Count uneaten pellets without allocating in each feeding path. */
  uneatenCount(): number {
    let count = 0;
    for (const food of this.food) if (!food.eaten) count++;
    return count;
  }

  // ---- Clean Up ----------------------------------------------------------
  // Tank > Clean Up lines the fish up in a neat grid for a few seconds:
  // the Finder's own joke, since System 7's Special menu and Mac OS 8's
  // View menu snapped icons into a grid. Pure whimsy, and it falls
  // apart the moment the tank has something better to do — a tap or a
  // feed breaks it up.
  /** Where each fish is to stand, and the tick the roll call ends.
   * Runtime only, never saved: a restored tank starts free. */
  private formation: { slots: Map<number, Slot>; until: number } | null =
    null;

  /** How long the fish hold their places, in ticks (about 8 s). */
  static readonly FORMATION_TICKS = 240;
  /** Fish per row: six fits the 320 px tank with a body between. */
  static readonly FORMATION_COLUMNS = 6;
  /** Rows are spread down the tank's usable depth. */
  static readonly FORMATION_TOP = 0.18;
  static readonly FORMATION_BOTTOM = 0.82;

  /** Line the tank up: every living fish takes a place in the grid.
   * Rows are filled from the top by where the fish already swim, and
   * the seats in a row are handed out left to right, both matched on
   * position rather than on size or name — see the body. Returns how
   * many were placed, so the caller can say nothing when there is
   * nobody to line up. */
  cleanUp(): number {
    const alive = this.fish.filter((f) => f.state !== "dead");
    if (!alive.length) return 0;
    const slots = new Map<number, Slot>();
    // Rows are decided by where the fish already are — the ones near
    // the top of the tank stand at the top — and inside a row each
    // fish takes the place nearest its own x. That pairing keeps every
    // trip shortest: a greedy "nearest free slot" hands the most
    // isolated fish the furthest one and it spends the whole roll call
    // crossing the tank, and a grid with a straggler still crossing
    // reads as broken rather than as a joke.
    const cols = Sim.FORMATION_COLUMNS;
    const rows = [...alive].sort((a, b) => a.y - b.y || a.id - b.id);
    for (let r = 0; r * cols < rows.length; r++) {
      const rowFish = rows.slice(r * cols, (r + 1) * cols);
      const rowSlots: Slot[] = [];
      for (let i = r * cols; i < Math.min((r + 1) * cols,
           rows.length); i++)
        rowSlots.push(gridSlot(i, rows.length, this.tank));
      rowSlots.sort((a, b) => a.x - b.x);
      [...rowFish].sort((a, b) => a.x - b.x).forEach((f, i) => {
        const p = rowSlots[i];
        if (!p) return;
        // Clamped into the fish's own swimming room: a big fish keeps a
        // wider berth of the glass, so an edge slot it could never
        // reach would have it swimming the width of the tank forever.
        const { x0, x1, y0, y1 } = this.room(f);
        slots.set(f.id, { x: Math.min(x1, Math.max(x0, p.x)),
                          y: Math.min(y1, Math.max(y0, p.y)) });
      });
    }
    this.formation =
      { slots, until: this.tickCount + Sim.FORMATION_TICKS };
    // Send everyone to their place at once. A fish parked on a hover —
    // or one whose wander target is already inside braking distance —
    // would otherwise keep re-arming the arrival branch and never
    // reach the decide() that hands it its slot, so it would hold its
    // old spot for the whole roll call. An idle tank is exactly when
    // somebody reaches for Clean Up, and an idle tank is full of
    // hovering fish.
    for (const f of alive) {
      f.hover = 0;
      this.decide(f);
    }
    // The pointer watch stands down: a fish drifting over to look at
    // the cursor would pull it off its place.
    this._noticeFish = [];
    this.notice = null;
    // Every fish re-decides at its next decision point, so none swims
    // off with a stale target.
    return slots.size;
  }

  /** Break up a formation early; a no-op when there is none. */
  dissolveFormation(): void { this.formation = null; }

  /** True while the fish are standing in their places. */
  get forming(): boolean {
    return this.formation !== null && this.tickCount < this.formation.until;
  }

  /** The place a fish is to hold, or null outside a formation. Read by
   * the tests that pin the grid, and by anything that wants to show
   * where the fish are meant to be. */
  slotFor(f: Fish): Slot | null {
    const form = this.formation;
    if (!form || this.tickCount >= form.until) return null;
    return form.slots.get(f.id) ?? null;
  }

  /** Drop a food pellet at x (kept off the side glass); it sinks to the
   * gravel. Returns the pellet, so callers can mark where it went in —
   * or null when the tank already holds MAX_UNEATEN uneaten pellets. */
  dropFood(x: number): Food | null {
    if (this.uneatenCount() >= MAX_UNEATEN) return null;
    this.dissolveFormation(); // dinner beats parade
    const cx = Math.min(Math.max(x, MARGIN), this.tank.width - MARGIN);
    const pellet = { x: cx, y: FOOD_ENTRY_Y, eaten: false, settled: 0,
                     golden: this.rand() < GOLDEN_ODDS };
    this.food.push(pellet);
    return pellet;
  }

  /** Replace `fraction` of the water with tap water at `temp` °C (the
   * original's 1–90%), siphoning settled pellets off the gravel. */
  changeWater(fraction: number, temp: number): void {
    for (let i = this.food.length - 1; i >= 0; i--)
      if (this.food[i]!.settled > 0) this.food.splice(i, 1);
    this.aquarium.changeWater(fraction, temp, this.residents());
    this.syncLife();
  }

  /** Knock on the glass: startle fish near (x, y), strength fading
   * with distance like the original's 1 − dist/radius falloff. */
  tap(x: number, y: number): void {
    this.dissolveFormation(); // roll call off, the glass has news
    for (const f of this.fish) {
      if (f.state === "dead") continue; // the dead do not startle
      const dx = f.x - x, dy = f.y - y;
      if (dx * dx + dy * dy < STARTLE_RADIUS * STARTLE_RADIUS) {
        const d = Math.max(Math.hypot(dx, dy), 1);
        const k = 1 - d / STARTLE_RADIUS;
        if (k < MIN_STARTLE_STRENGTH) continue;
        this.startle(f, dx, dy, d, k, 0);
      }
    }
  }

  /** The fish whose body covers tank point (x, y): its drawn box at
   * its growth, at least HIT_MIN px each way (a small fish, or one
   * whose sheet isn't bound yet), the nearest centre where bodies
   * overlap. The hover tip and Get Info both pick with it. */
  fishAt(x: number, y: number): Fish | null {
    let best: Fish | null = null, bd = 1;
    for (const f of this.fish) {
      const d = Math.max(
        Math.abs(x - f.x) / Math.max(HIT_MIN, this.halfW(f)),
        Math.abs(y - f.y) / Math.max(HIT_MIN, this.halfH(f)));
      if (d <= bd) { bd = d; best = f; }
    }
    return best;
  }

  /** Light set from outside (the clock timer), or null for the sim's
   * own demo cycle. The caller reads the clock so the sim stays
   * tick-only and deterministic. */
  private lightOverride: number | null = null;
  setLight(v: number | null): void { this.lightOverride = v; }

  /** 0.3 = demo night, 1 = full daylight. */
  get light(): number {
    return this.lightOverride ??
      demoLight((this.tickCount % DAY_TICKS) / DAY_TICKS);
  }

  tick(): void {
    this.tickCount++;
    // A roll call that has run its course is forgotten, so a fish
    // removed later has no stale slot to look up.
    if (this.formation && this.tickCount >= this.formation.until)
      this.formation = null;
    const lt = this.light;
    this.darkTicks = lt < SLEEP_LIGHT ? this.darkTicks + 1 : 0;
    this.brightTicks = lt >= WAKE_LIGHT ? this.brightTicks + 1 : 0;
    // The hovered pointer is noticed by calm fish — only drifters
    // look up; seeking and startled fish have other business. A
    // watcher keeps watching while it stays in range (a roll to face
    // the pointer is part of watching), so the crowd is stable instead
    // of a new pick every tick re-drawing the members.
    const n = this.notice;
    const inRange = (f: Fish): boolean => !!n &&
      (f.x - n.x) ** 2 + (f.y - n.y) ** 2 < NOTICE_RADIUS * NOTICE_RADIUS;
    this._noticeFish = this._noticeFish.filter((f) =>
      this.fish.includes(f) && f.state !== "dead" && inRange(f) &&
      f.hideTicks === 0 && (f.state === "drift" || f.state === "turn"));
    if (n && !this.forming && this._noticeFish.length < NOTICE_CAP) {
      // Fill the open slots with the nearest drifters not already
      // watching — a small crowd presses the glass, like the original.
      const cand: { f: Fish; d: number }[] = [];
      for (const f of this.fish) {
        // A fish hiding from a knock stays in cover.
        if (f.state !== "drift" || f.hideTicks > 0 ||
            this._noticeFish.includes(f))
          continue;
        const d = (f.x - n.x) ** 2 + (f.y - n.y) ** 2;
        if (d < NOTICE_RADIUS * NOTICE_RADIUS) cand.push({ f, d });
      }
      cand.sort((a, b) => a.d - b.d);
      for (const c of cand) {
        if (this._noticeFish.length >= NOTICE_CAP) break;
        this._noticeFish.push(c.f);
      }
    }
    for (const f of this.fish) this.tickFish(f);
    // Panic propagates: a freshly darting fish startles close
    // neighbors — fish-on-fish reaction on the same distance falloff.
    for (const a of this.fish) {
      if (a.state === "dead" || a.state !== "startle" || a.stateTicks > 4 ||
          a.panicHops >= MAX_PANIC_HOPS) continue;
      for (const b of this.fish) {
        if (b === a || b.state === "startle" || b.state === "dead") continue;
        const dx = b.x - a.x, dy = b.y - a.y;
        if (dx * dx + dy * dy >= PROP_RADIUS * PROP_RADIUS) continue;
        const d = Math.max(Math.hypot(dx, dy), 1);
        const k = 0.5 * (1 - d / PROP_RADIUS);
        if (k < MIN_STARTLE_STRENGTH) continue;
        this.startle(b, dx, dy, d, k, a.panicHops + 1);
      }
    }
    for (let i = this.food.length - 1; i >= 0; i--) {
      const fd = this.food[i]!;
      if (fd.eaten) { this.food.splice(i, 1); continue; }
      if (fd.y < this.tank.height - BOTTOM_PAD) {
        fd.y += FOOD_SINK;
      } else {
        fd.settled++;
        // Uneaten, it breaks up into the water (the aquarium model
        // dissolves it into what clouds the water and feeds the filter).
        if (fd.settled >= FOOD_ROT_TICKS) {
          this.food.splice(i, 1);
          this.aquarium.spoil(PELLET_UNITS);
        }
      }
    }
    // Ambient: the odd bubble works loose from the gravel.
    if (this.rand() < AMBIENT_BUBBLE)
      this.bubbles.push({
        x: MARGIN + this.rand() * (this.tank.width - MARGIN * 2),
        y: this.tank.height - BOTTOM_PAD - 2,
      });
    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      const b = this.bubbles[i]!;
      b.y -= BUBBLE_RISE;
      if (b.y <= SURFACE) this.bubbles.splice(i, 1);
    }
  }

  private tickFish(f: Fish): void {
    f.stateTicks++;
    f.phase++;
    // A corpse ignores hunger, panic and the sleep clock: the original's
    // dying drift rides up belly-up, floats, sinks, and rests.
    if (f.state === "dead") { this.tickCorpse(f); return; }
    // A weakened fish swims slower (the original: 1% per health point
    // below its species' sickness threshold); panic ignores it.
    const vigor = f.life ? vigorOf(f.life, this.careOf(f)) : 1;

    // Night falls: any unpanicked fish beds down. A sleeping fish
    // wakes at dawn; a knock on the glass wakes it instantly (the
    // startle branch runs its course, then it beds back down while
    // it's still dark).
    // A hungry fish gets up for food dropped at night rather than
    // starve until dawn with pellets rotting under its nose — the
    // same bar the awake snack rule uses, so a well-fed fish short-
    // circuits before the pellet scan: at snack hunger it must smell
    // the pellet (within NOTICE_DIST), at seek hunger any pellet
    // wakes it.
    const peckish = this.foodFor(f) !== null;
    // Its own bedtime and lie-in, fixed by its id: no rand() draw, so
    // seeded runs elsewhere don't shift. The +1 matters: mix32(0) is 0,
    // which would make fish 0 first to bed and first up every night.
    const h = mix32(f.id + 1);
    if (f.state === "sleep") {
      // A fish already in bed gets up for the roll call; the place it
      // has to be is set below, where the formation is consulted.
      if (this.forming ||
          this.brightTicks > LIE_IN_MIN + (h >>> 16) % LIE_IN_SPREAD ||
          peckish) {
        this.setState(f, "drift");
        this.decide(f);
        this.maybeTurn(f); // like the startle exit: roll, don't pitch over
      }
    } else if (f.state !== "startle" && !peckish &&
               this.darkTicks > BEDTIME_MIN + h % BEDTIME_SPREAD) {
      // A fish stands the roll call even at night.
      if (!this.forming) this.setState(f, "sleep");
    }

    if (f.state === "sleep") {
      // Settle onto the gravel and idle in place: a weak stroke keeps
      // the tail wafting without wandering; food is ignored. The
      // settle is bidirectional — a fish startled below the resting
      // line mid-night rises back to it.
      const floor = this.tank.height - BOTTOM_PAD - 4;
      f.y += Math.max(-0.4, Math.min(0.4, floor - f.y));
      f.speed = Math.max(f.speed * 0.98, f.cruise * 0.04);
      // Level out: a fish that bedded down mid-climb or mid-dive
      // would otherwise rest tilted (up to pitch()'s 45° clamp).
      const level = wrapAngle((f.facing > 0 ? 0 : Math.PI) - f.heading);
      f.heading = wrapAngle(f.heading +
        Math.min(TURN_RATE, Math.max(-TURN_RATE, level)));
      f.vy = 0;
    } else if (f.state === "startle") {
      f.x += f.speed * f.facing;
      f.y += f.vy;
      f.speed *= 0.94;
      f.vy *= 0.94;
      f.heading = Math.atan2(f.vy, f.speed * f.facing);
      if (f.stateTicks > f.startleLen) {
        this.setState(f, "drift");
        this.decide(f);
        this.maybeTurn(f);
      }
    } else if (f.state === "turn") {
      // Barrel roll through the pose ring: the fish drifts on its old
      // heading while the renderer steps pose groups toward the
      // opposite profile. Facing flips as the roll passes edge-on.
      const vx = Math.cos(f.heading) * f.speed * vigor;
      const vy = Math.sin(f.heading) * f.speed * vigor;
      f.x += vx;
      f.y += vy;
      f.vy = vy;
      f.speed *= 0.88;
      if (f.stateTicks >= TURN_TICKS >> 1 && f.facing === f.turnFrom) {
        f.facing = (-f.facing) as 1 | -1;
      }
      if (f.stateTicks >= TURN_TICKS) {
        // Facing already flipped mid-roll; head for the target on that
        // side. The roll bled off most of the speed, and the new stroke
        // builds it back from there.
        // A forced roll (the golden pellet's) can leave a freshly
        // decided target behind the new facing — mirror it across the
        // fish rather than pitch against the clamp swimming away.
        if ((f.x - f.tx) * f.facing > TURN_SLACK) {
          const { x0, x1 } = this.room(f);
          f.tx = Math.min(x1, Math.max(x0, 2 * f.x - f.tx));
        }
        const axis = f.facing > 0 ? 0 : Math.PI;
        f.heading = wrapAngle(axis + clampPitch(
          wrapAngle(Math.atan2(f.ty - f.y, f.tx - f.x) - axis)));
        this.setState(f, "drift");
        f.phase = 0;
        f.latch = -1;
      }
    } else if (f.hover > 0 && !peckish && !this._noticeFish.includes(f)) {
      // Hovering: coast to a stop and hang there, level, fins going.
      f.hover--;
      f.speed = Math.max(f.speed * HOVER_DECAY, f.cruise * 0.04);
      const level = wrapAngle((f.facing > 0 ? 0 : Math.PI) - f.heading);
      f.heading = wrapAngle(f.heading +
        Math.min(TURN_RATE, Math.max(-TURN_RATE, level)));
      f.vy = Math.sin(f.heading) * f.speed * vigor;
      f.x += Math.cos(f.heading) * f.speed * vigor;
      f.y += f.vy;
      if (f.hover === 0) {
        this.decide(f);
        this.maybeTurn(f);
      }
    } else {
      // Food or the pointer cuts a hover short.
      f.hover = 0;
      const food = this.foodFor(f);
      let turning = false;
      if (food) {
        // Seeking carries the current speed on rather than restarting
        // the stroke ramp from wherever the wander stroke left it.
        if (f.state !== "seek") this.resumeStroke(f);
        this.setState(f, "seek");
        f.tx = food.x; f.ty = food.y;
        turning = this.maybeTurn(f);
      } else if (f.state === "seek") {
        // The pellet is gone: eaten by another fish, rotted, or the
        // water turned. Give up on it and wander off.
        this.setState(f, "drift");
        this.decide(f);
        turning = this.maybeTurn(f);
      }
      let dist = Math.hypot(f.tx - f.x, f.ty - f.y);
      const rank = this._noticeFish.indexOf(f);
      const n = rank >= 0 ? this.notice : null;
      const nd = n ? Math.hypot(n.x - f.x, n.y - f.y) : Infinity;
      // A big fish stops with its nose, not its middle, by the
      // pointer; later arrivals stop a step farther out so a gathered
      // crowd reads as a loose arc, not a stack. The clamp keeps a
      // large fish's hold point inside the notice radius — outside it
      // the watcher would drop out of range, drift back in, and
      // flap between watching and wandering.
      // The cap is per-rank: a lower rank's ceiling sits one stagger
      // inside the next rank's, so capped watchers still fan out
      // instead of collapsing onto the same ring. The floor is
      // rank-staggered for the same reason — a flat floor would
      // collapse every floored rank onto one ring after a retune.
      const cap = Math.max(
        NOTICE_STANDOFF + Math.max(0, rank) * NOTICE_STAGGER,
        NOTICE_RADIUS - 4 -
          (NOTICE_CAP - 1 - Math.max(0, rank)) * NOTICE_STAGGER);
      const standoff = Math.min(cap,
        NOTICE_STANDOFF + this.halfW(f) +
        Math.max(0, rank) * NOTICE_STAGGER);
      // A fish watching the pointer from inside the standoff holds
      // there instead of re-deciding.
      if (!food && !turning && nd > standoff &&
          (f.phase >= MOVE_TICKS || dist < 4 ||
           (this.forming && f.phase >= FORMATION_DECIDE_TICKS))) {
        if (dist >= BRAKE_DIST && f.strokes < MAX_STROKES) {
          // Out of budget short of the destination: another stroke at
          // the same one, carrying the speed it has.
          f.strokes++;
          this.resumeStroke(f);
        } else if (dist < BRAKE_DIST && f.hideTicks === 0 && rank < 0 &&
                   (this.forming || this.rand() < HOVER_ODDS)) {
          // Arrived (not pressed to the glass): sometimes hang here.
          // A fish at its place in a Clean Up always does, and holds
          // on longer, so the grid reads as a grid.
          f.hover = this.forming ? FORMATION_HOLD_TICKS
            : HOVER_TICKS_MIN +
              Math.floor(this.rand() * HOVER_TICKS_RANGE);
          f.tx = f.x; f.ty = f.y;
          f.phase = 0;
          f.latch = -1;
          // The trip is done: refund the stroke budget, as the wander
          // path's decide() does. A fish that crossed the tank to a
          // Clean Up place would otherwise arrive with its budget
          // spent and hold on a lurch for the rest of the call.
          f.strokes = 0;
          this.noteRest(f.x, f.y);
          dist = 0;
        } else {
          this.decide(f);
          dist = Math.hypot(f.tx - f.x, f.ty - f.y);
        }
        turning = f.hover > 0 ? false : this.maybeTurn(f);
      }
      // A brake latched on an earlier target, or on a pellet that has
      // since sunk away, would leave the fish crawling after the food.
      if (food && f.latch >= 0 && dist > BRAKE_DIST) this.resumeStroke(f);
      // Curiosity: the fish that noticed the pointer drifts toward it
      // — hunger (food, above) outranks it, and inside the standoff
      // it just hovers there. The guard measures fish-to-pointer, not
      // fish-to-target: a fresh decide() re-rolls tx/ty, so `dist`
      // alone would re-pin a hovering fish to the cursor forever.
      // The watcher is picked before this tick's food check, so a fish
      // that just found a pellet is still it: without `!food` a pointer
      // behind it rolls it away from the pellet, every time it re-aims.
      if (n && !food && nd > standoff) {
        // Aim just short of the pointer, on the fish's side of it, and
        // roll to face it: steering alone can't reverse, so a pointer
        // behind the fish would pin it at the pitch limit.
        const k = standoff * 0.5 / nd;
        f.tx = n.x + (f.x - n.x) * k;
        f.ty = n.y + (f.y - n.y) * k;
        dist = Math.hypot(f.tx - f.x, f.ty - f.y);
        if (!turning) turning = this.maybeTurn(f);
      }

      // Steer the continuous heading toward the destination; the fish
      // curves instead of snapping around. A fish that just entered a
      // turn keeps its old heading untouched — the roll drifts on it.
      // Steering works in pitch off the facing axis, clamped to
      // MAX_PITCH, so the heading never swings round to the other side:
      // facing changes only by rolling, never as a one-frame mirror.
      // A wanderer aims at a target behind it (overshot mid-stroke; it
      // rolls at its next decision) as if mirrored ahead. Aimed at
      // directly, the pitch clamps to full climb or full dive by which
      // side of the target's depth the fish is on, and flips each time
      // it crosses that depth: a rapid up-down waggle. Mirrored, it
      // eases level onto the target's depth. A seeker still aims
      // straight at its pellet, past vertical if need be.
      const axis = f.facing > 0 ? 0 : Math.PI;
      const cur = clampPitch(wrapAngle(f.heading - axis));
      // A fish hurrying to its place in a Clean Up pushes harder than
      // it cruises: at the sim's own pace a fish at the far side of
      // the tank is still crossing after the roll call has ended, and
      // a grid with one straggler reads as a bug, not a joke. The
      // ceiling applies only while it is on its way; the brake and the
      // arrival are untouched, so it settles exactly as it would
      // otherwise.
      const ceiling = this.forming ? f.cruise * FORMATION_SPEED : f.cruise;
      const aimX = food ? f.tx - f.x : Math.abs(f.tx - f.x) * f.facing;
      const want = turning ? cur : clampPitch(
        wrapAngle(Math.atan2(f.ty - f.y, aimX) - axis),
        food ? MAX_PITCH : WANDER_PITCH);
      f.heading = wrapAngle(axis + cur +
        Math.min(TURN_RATE, Math.max(-TURN_RATE, want - cur)));

      // A roll that began on this tick owns its own integration from
      // the turn branch — running this branch's stroke pulse and step
      // too would move the fish twice on the entry tick. The eat check
      // sits inside the guard on purpose: the bite lands a tick later
      // once the roll has committed, and eating now would setState out
      // of the turn that was just entered.
      if (!turning) {
        // Stroke pulse — the original's "fin push": quadratic acceleration
        // out of the decision, then quadratic braking once the destination
        // region is reached (dart-and-glide, not linear cruise). A new
        // stroke glides on the speed it still carries until the ramp
        // catches up, so fish never stop dead between strokes.
        if (f.latch < 0) {
          if (dist < BRAKE_DIST) { f.latch = f.phase; f.peak = f.speed; }
          else f.speed = Math.max(f.speed * GLIDE, Math.min(ceiling,
                                  ceiling * (f.phase + 1) ** 2 / RAMP_DIV));
        } else {
          const g = f.phase - f.latch;
          // A seeking fish keeps a brake floor near pellet-fall speed so
          // it doesn't idle while food sinks past it. The floor is
          // pre-vigor — dividing by vigor would cancel the slowdown a
          // weakened fish is meant to suffer (the vx/vy multiply below
          // restores it), so a very sick fish can indeed lose a pellet
          // to the gravel. That's the point of the penalty.
          const floor = food
            ? Math.min(ceiling,
                       Math.max(ceiling * 0.15, FOOD_SINK * 1.5))
            : ceiling * 0.15;
          f.speed = Math.max(floor, f.peak - g * g * f.peak / BRAKE_DIV);
        }

        const vx = Math.cos(f.heading) * f.speed * vigor;
        const vy = Math.sin(f.heading) * f.speed * vigor;
        f.x += vx;
        f.y += vy;
        f.vy = vy;

        if (food) {
          const d = Math.max(Math.hypot(food.x - f.x, food.y - f.y), 1);
          // A big fish can't sink to a settled pellet's depth or press
          // its centre against the side glass; it eats what comes within
          // reach of its body. EDGE_KEEP matches room()'s floor clamp, so
          // the reach spans the depth gap, and the pellet's distance
          // outside room()'s sides is added to span the wall gap (at a
          // corner the two gaps sum to more than their hypotenuse).
          const { x0, x1 } = this.room(f);
          const wallGap = Math.max(0, x0 - food.x, food.x - x1);
          if (d < Math.max(EAT_DIST, this.halfH(f) * EDGE_KEEP) + wallGap) {
            food.eaten = true;
            // It eats until full; what it can't finish breaks up.
            this.aquarium.spoil(this.aquarium.feed(this.resident(f), PELLET_UNITS));
            f.hunger = hungerOf(this.lifeOf(f));
            // A gulped pellet lets a little air loose — one bubble rises
            // from the meal and pops at the surface on its own clock.
            this.bubbles.push({ x: food.x, y: food.y });
            // A meal puts a little size on — asymptotic toward adult.
            f.scale += (MAX_SCALE - f.scale) * GROWTH;
            // The stomach grows with the fish, or an adult keeps a
            // juvenile appetite; the share it holds survives the rescale.
            rescaleStomach(this.lifeOf(f), this.weightOf(f));
            this.setState(f, "drift");
            this.decide(f);
            if (food.golden) {
              this.events.push({ type: "golden", fish: f });
              // A golden meal earns a victory roll whether or not the
              // next destination lies behind.
              this.startTurn(f, this.rand() < 0.5 ? 1 : -1);
            } else {
              // The next destination may lie behind: roll to it now rather
              // than pitching against the clamp until the next decision.
              this.maybeTurn(f);
            }
          }
        }
      }
    }

    if (f.state !== "sleep") this.stepDepth(f);

    const jolt = this.sneezes.get(f);
    if (jolt !== undefined) {
      f.x -= f.facing * SNEEZE_JOLT[jolt]!;
      if (jolt + 1 < SNEEZE_JOLT.length) this.sneezes.set(f, jolt + 1);
      else this.sneezes.delete(f);
    }

    const { x0, x1, y0, y1 } = this.room(f);
    let hit = false;
    // Direction back into the tank from a side wall the fish reached.
    const away = f.x < x0 ? 1 : f.x > x1 ? -1 : 0;
    if (away) {
      f.x = away > 0 ? x0 : x1; hit = true;
      if (f.state === "startle") {
        // A startle rebuilds its heading from facing every tick, so
        // bounce the facing itself or the fish stays pressed there.
        if (f.facing !== away) {
          f.facing = away;
          f.speed *= STARTLE_BOUNCE;
        }
      } else if (f.state === "turn") {
        // Glance off the wall instead of keeping a heading into it.
        if (Math.cos(f.heading) * away < 0)
          f.heading = wrapAngle(Math.PI - f.heading);
      }
      // Drift and seek keep their heading: mirroring it would swim the
      // fish backwards. Drift re-decides early below and rolls toward
      // its new target; seek rolls when it re-aims at the pellet.
    }
    if (f.y < y0) {
      f.y = y0; hit = true;
      if (Math.sin(f.heading) < 0) f.heading = -f.heading;
      if (f.vy < 0 && f.state === "startle") f.vy = -f.vy;
    }
    if (f.y > y1) {
      f.y = y1; hit = true;
      if (Math.sin(f.heading) > 0) f.heading = -f.heading;
      if (f.vy > 0 && f.state === "startle") f.vy = -f.vy;
    }
    // A hard clamp means the movement ran out of room — decide early.
    // Not while seeking: phase is also the brake's clock, and a fish
    // waiting under the surface for a pellet would stall. Nor needed
    // while seeking — the eat reach spans room()'s side gap plus
    // EDGE_KEEP of body height, so a pellet beyond the walls is still
    // edible from the boundary; a seeker pressed to the glass slides
    // to it rather than sticking.
    if (hit && f.state === "drift") {
      // A hover that coasted into the glass ends there too.
      f.hover = 0;
      f.phase = Math.max(f.phase, MOVE_TICKS);
      f.strokes = MAX_STROKES;
    }

    // Fish gasp in foul water — bubbles come up to twice as often.
    // Bubbles leave from the mouth, not the middle of a big body.
    if (this.rand() < BUBBLE_CHANCE * (2 - this.waterQuality)) {
      this.bubbles.push({
        x: f.x + f.facing * Math.max(6, this.halfW(f) - 3), y: f.y - 3 });
    }
    // A sick fish sneezes now and then: a puff of a bubble and a little
    // jolt backwards, so the sickness shows in more than its pallor.
    // The roll comes only for a sick fish, so a healthy tank draws the
    // same numbers as before.
    if (f.life?.sick && !this.sneezes.has(f) &&
        this.rand() < SNEEZE_CHANCE) {
      this.bubbles.push({
        x: f.x + f.facing * Math.max(6, this.halfW(f) - 1), y: f.y - 1 });
      this.sneezes.set(f, 0);
    }
  }

  /** A dead fish rolls belly-up and rises to the surface, floats there
   * a while, then sinks and comes to rest on the gravel, where it stays
   * until it is taken out (Do_Dieing_Event). */
  private tickCorpse(f: Fish): void {
    // A fish that died mid-sneeze doesn't jolt on as a corpse.
    this.sneezes.delete(f);
    // A corpse isn't bound by the fish's living depth band: it floats
    // just under the surface and finally rests on the gravel
    // (Do_Dieing_Event), so use tank-wide bounds with a body margin.
    const y0 = SURFACE + this.halfH(f);
    const y1 = this.tank.height - this.halfH(f);
    f.speed = 0;
    f.vy = 0;
    f.heading = f.facing > 0 ? 0 : Math.PI;
    switch (f.corpse ?? "rise") {
      case "rise":
        f.y = Math.max(y0, f.y - CORPSE_RISE);
        f.x = Math.min(this.tank.width, Math.max(0,
          f.x + (this.rand() - 0.5) * 0.4));
        if (f.y <= y0) {
          f.corpse = "float";
          f.deadTicks = Math.floor(this.rand() * CORPSE_FLOAT_MAX);
        } else f.corpse = "rise";
        break;
      case "float":
        f.deadTicks = (f.deadTicks ?? 0) - 1;
        if (f.deadTicks <= 0) f.corpse = "sink";
        break;
      case "sink":
        f.y = Math.min(y1, f.y + CORPSE_SINK);
        if (f.y >= y1) f.corpse = "rest";
        break;
      case "rest":
        break;
    }
  }

  /**
   * Pick a new destination and reset the stroke. Wander targets stay in
   * the fish's depth band; occasionally the band itself migrates, like
   * the original's per-tick swim-bound jitter.
   */
  private decide(f: Fish): void {
    // Every new trip starts a fresh stroke and refunds the budget, a
    // trip to a formation slot included. The formation's shorter
    // cadence can spend it before a slow fish arrives; retaining it
    // would keep resetting the ramp instead of giving the fish another
    // speed-preserving stroke. Nothing below reads these three.
    f.phase = 0;
    f.latch = -1;
    f.strokes = 0;
    // A Clean Up overrides every other destination: the fish's place in
    // the grid is where it is going, until the roll call ends.
    const slot = this.slotFor(f);
    if (slot) {
      const { x0, x1, y0, y1 } = this.room(f);
      f.tx = Math.min(x1, Math.max(x0, slot.x));
      f.ty = Math.min(y1, Math.max(y0, slot.y));
      return;
    }
    const { x0, x1, y0, y1 } = this.room(f);
    if (f.hideTicks > 0 && f.hideIn) {
      // Hiding: potter about behind the cover, below its top.
      const c = f.hideIn, m = Math.min(8, (c.x1 - c.x0) / 4);
      if (f.z < c.depth) {
        f.tx = Math.min(x1, Math.max(x0,
          c.x0 + m + this.zRand() * Math.max(0, c.x1 - c.x0 - 2 * m)));
      } else {
        // Still in front of the art (the dart outran the depth change):
        // swim clear of it on the side the fish faces, where it can
        // slip behind without a roll, then go in.
        const hw = Math.max(this.halfW(f), DEFAULT_BODY / 2);
        const right = c.x1 + hw + 2, left = c.x0 - hw - 2;
        const ahead = f.facing > 0 ? right : left;
        f.tx = Math.min(x1, Math.max(x0,
          ahead > x0 && ahead < x1 ? ahead : f.facing > 0 ? left : right));
      }
      const top = Math.min(y1, Math.max(y0, c.top + this.halfH(f)));
      f.ty = top + this.zRand() * (y1 - top);
      return;
    }
    if (this.rand() < BAND_SHIFT) f.bandY = y0 + this.rand() * (y1 - y0);
    const reach = REACH_BODIES * Math.max(DEFAULT_BODY, 2 * this.halfW(f));
    // A draw past a wall bounces back off it, so a fish at the glass
    // isn't handed the spot it is already pressed against.
    let tx = f.x + (this.rand() - 0.5) * 2 * reach;
    if (tx > x1) tx = 2 * x1 - tx;
    if (tx < x0) tx = 2 * x0 - tx;
    f.tx = Math.min(x1, Math.max(x0, tx));
    if ((f.tx - f.x) * f.facing < 0 && this.rand() < AHEAD_BIAS) {
      const mx = Math.min(x1, Math.max(x0, 2 * f.x - f.tx));
      if (Math.abs(mx - f.x) > MIRROR_MIN) f.tx = mx;
    }
    // A starving fish begs where the food lands — while the water is
    // still clean enough to keep an appetite (the seek gate).
    const begging = this.isBegging(f);
    if (begging) f.bandY = Math.min(f.bandY, y0 + BAND_HALF);
    // Gasping: foul water shrinks the usable depth toward the surface,
    // so fish hang just under it until filtration recovers. A little
    // gasp-scaled slack from the id keeps a gasping school off one
    // exact row without re-rolling (and flickering) every decision.
    const gasp =
      Math.max(0, (GASP_QUALITY - this.waterQuality) / GASP_QUALITY);
    const ceiling = y1 - gasp * (y1 - y0) + gasp * (f.id % 9);
    f.ty = Math.min(ceiling,
      Math.max(y0, f.bandY + (this.rand() - 0.5) * 2 * BAND_HALF));
    // A leg climbs or dives only so far; a far band takes a few legs.
    // Gasping and begging fish head for the surface in one go.
    if (gasp === 0 && !begging)
      f.ty = Math.min(f.y + REACH_Y, Math.max(f.y - REACH_Y, f.ty));
    // Schooling: a same-species wander sometimes anchors on a
    // schoolmate's neighborhood — loose grouping, not lockstep. Starter
    // fish share species "" but take sprite sheets round-robin, so they
    // look like different species: they don't school.
    // A begging fish stays under the surface rather than follow a mate.
    if (f.species && !begging && this.rand() < SCHOOL_PULL) {
      const mates = this.fish.filter(
        (m) => m !== f && m.species === f.species && m.state !== "dead");
      if (mates.length) {
        const m = mates[(this.rand() * mates.length) | 0]!;
        f.tx = Math.min(x1, Math.max(x0,
          m.x + (this.rand() - 0.5) * 2 * SCHOOL_RADIUS));
        // Half the x-spread vertically — schools sit flat in a band,
        // under the surface while they gasp.
        f.ty = Math.min(ceiling, Math.max(y0,
          m.y + (this.rand() - 0.5) * SCHOOL_RADIUS));
      }
    }
    // A sick fish keeps to the bottom of its range (Calc_New_Dest_Vert).
    if (f.life?.sick)
      f.ty = y0 + (y1 - y0) * (SICK_DEPTH + this.rand() * (1 - SICK_DEPTH));
    if (this.zRand() < Z_SHIFT) f.tz = Z_MIN + this.zRand() * (Z_MAX - Z_MIN);
  }

  /** Re-arm the stroke ramp at the fish's current speed, so it keeps
   * accelerating from there instead of dropping to the ramp's start. */
  private resumeStroke(f: Fish): void {
    f.latch = -1;
    f.phase = Math.max(0,
      Math.ceil(Math.sqrt(f.speed / f.cruise * RAMP_DIV)) - 1);
  }

  /** Scare a fish into a dart away from the scare, strength k in (0, 1].
   * A scare only ever speeds a fish up: even a faint one reads as a
   * flinch past its cruise, never as slowing down. The cap stops
   * repeated taps from compounding. */
  private startle(f: Fish, dx: number, dy: number, d: number, k: number,
                  hops: number): void {
    f.hover = 0;
    f.state = "startle";
    f.stateTicks = 0;
    f.startleLen = Math.round(STARTLE_TICKS * (0.5 + 0.5 * k));
    f.panicHops = hops;
    f.facing = dx >= 0 ? 1 : -1;
    // Never below cruise: a fish faster than the cap (a restored save
    // may carry one) must not be braked by a scare.
    f.speed = Math.max(f.cruise, Math.min(STARTLE_MAX_SPEED,
      Math.max(f.speed, f.cruise * (1 + STARTLE_BOOST * k))));
    f.vy = (dy / d) * 2.5 * k;
    this.seekCover(f);
  }

  /** A scared fish makes for the nearest decor it can get behind, and
   * stays there a few seconds (the original's guide: accessories give
   * "your shy fish a place to hide"). No cover in reach: it just darts. */
  private seekCover(f: Fish): void {
    let best: Cover | undefined, bd = HIDE_RADIUS;
    for (const c of this.cover) {
      if (c.depth < HIDE_MIN_DEPTH) continue;
      // A fish already inside a piece's span can't slip behind it
      // without passing through it, unless it is behind already.
      const inside = f.x > c.x0 && f.x < c.x1;
      if (inside && f.z >= c.depth) continue;
      const d = inside ? 0 : Math.min(Math.abs(f.x - c.x0), Math.abs(f.x - c.x1));
      if (d < bd) { bd = d; best = c; }
    }
    if (!best) return;
    f.hideIn = best;
    f.hideTicks = HIDE_TICKS_MIN + Math.floor(this.zRand() * HIDE_TICKS_RANGE);
    f.tz = Math.max(0, best.depth - HIDE_BEHIND);
  }

  /** Move toward the target depth, never through a piece of decor the
   * fish's body overlaps — that would pop it from behind the art to in
   * front of it. It changes depth in open water, or above the art. */
  private stepDepth(f: Fish): void {
    if (f.hideTicks > 0 && f.state !== "startle") {
      // Time up, or the decor changed (any add or removal re-spaces
      // every piece, so the old cover is gone): back to open water.
      if (!f.hideIn || !this.cover.includes(f.hideIn) || --f.hideTicks === 0) {
        f.hideTicks = 0;
        delete f.hideIn;
        f.tz = Z_MIN + this.zRand() * (Z_MAX - Z_MIN);
      }
    }
    const rate = f.hideTicks > 0 ? Z_DART : Z_RATE;
    const nz = f.z + Math.max(-rate, Math.min(rate, f.tz - f.z));
    if (nz === f.z) return;
    const hw = this.halfW(f), hh = this.halfH(f);
    for (const c of this.cover) {
      if ((f.z < c.depth) === (nz < c.depth)) continue;
      if (f.x + hw > c.x0 && f.x - hw < c.x1 && f.y + hh > c.top) return;
    }
    const was = f.z;
    f.z = nz;
    // Waiting beside its cover, the fish just got behind it: go in.
    const c = f.hideIn;
    if (c && f.hideTicks > 0 && was >= c.depth && nz < c.depth &&
        f.state === "drift") {
      this.decide(f);
      this.maybeTurn(f);
    }
  }

  /** A target behind the fish needs a reversal — the original plays
   * the roll-through-edge-on turn rather than steering through it.
   * A near-vertical target only slightly behind just pitches over.
   * Returns whether the roll began. */
  private maybeTurn(f: Fish): boolean {
    const back = (f.x - f.tx) * f.facing;
    if (back <= 0) return false;
    const want = Math.atan2(f.ty - f.y, f.tx - f.x);
    if (back > TURN_SLACK ||
        Math.abs(wrapAngle(want - (f.facing > 0 ? 0 : Math.PI))) > MAX_PITCH) {
      // Both half-rings reach the opposite profile; pick randomly.
      this.startTurn(f, this.rand() < 0.5 ? 1 : -1);
      return true;
    }
    return false;
  }

  /** Enter the roll-through-edge-on turn: resets the roll clock and
   * remembers the entry profile so the mid-roll flip can fire once. */
  private startTurn(f: Fish, dir: 1 | -1): void {
    this.setState(f, "turn");
    f.turnFrom = f.facing;
    f.turnDir = dir;
  }

  /** Half the body's drawn width and height at its current growth. */
  private halfW(f: Fish): number { return (f.halfW ?? 0) * f.scale; }
  private halfH(f: Fish): number { return (f.halfH ?? 0) * f.scale; }

  /** Where a fish's centre may go: MARGIN from the walls for small
   * sprites, most of the body's half-extent for big ones. */
  private room(f: Fish): { x0: number; x1: number; y0: number; y1: number } {
    const { width: w, height: h } = this.tank;
    const kx = this.halfW(f) * EDGE_KEEP, ky = this.halfH(f) * EDGE_KEEP;
    const x0 = Math.min(Math.max(MARGIN, kx), w / 2);
    const y0 = Math.min(SURFACE + Math.max(MARGIN, ky), h / 2);
    return { x0, x1: w - x0, y0,
             y1: Math.max(y0, h - Math.max(BOTTOM_PAD, ky)) };
  }

  private deliverFry(): void {
    const now = this.aquarium.minutes;
    for (const f of this.fish) {
      if (!f.pregnant || f.state === "dead" || f.life?.dead) continue;
      if (now - f.pregnant.since < GESTATION_MINUTES) continue;
      if (this.fish.length >= FISH_CAP) return; // wait for room
      const { father } = f.pregnant;
      delete f.pregnant;
      const fry = this.addFish({
        species: f.species, x: f.x,
        y: Math.min(f.y + 10, this.tank.height - BOTTOM_PAD - 4),
        facing: f.facing, heading: f.heading,
        cruise: f.cruise, hunger: 0.3, scale: FRY_SCALE,
        z: f.z, parents: [f.id, father],
        ...(f.sheetIdx !== undefined ? { sheetIdx: f.sheetIdx } : {}),
        ...(f.pack !== undefined ? { pack: f.pack } : {}),
        // Without the entry a restored fry rebinds through the pack's
        // last-registered slot and adopts that species' art (main.ts
        // remapSheetIdx backfills it, so the mistake is permanent).
        ...(f.entry !== undefined ? { entry: f.entry } : {}),
      });
      // Born today: a fry starts its life at age 0, not as the young
      // adult a newly bought fish arrives as.
      fry.life = this.newLifeFor(fry, this.careOf(fry), 0);
      this.events.push({ type: "birth", fish: fry });
    }
  }

  private couple(): void {
    // Couplings: each female rolls once per tank day, and only a male of
    // her species in the tank can father it — same-sex company never
    // breeds. A full tank conceives nothing.
    if (this.fish.length >= FISH_CAP) return;
    const bySpecies = new Map<string, { females: Fish[]; males: Fish[] }>();
    for (const f of this.fish) {
      const l = f.life;
      if (!f.species || f.state === "dead" || !l || l.dead || l.sick != null ||
          l.health < BREED_HEALTH || f.pregnant ||
          l.age < this.careOf(f).breedAge * MINUTES_PER_DAY) continue;
      let g = bySpecies.get(f.species);
      if (!g) bySpecies.set(f.species, g = { females: [], males: [] });
      (f.sex === "female" ? g.females : g.males).push(f);
    }
    for (const { females, males } of bySpecies.values()) {
      if (!males.length) continue;
      for (const female of females) {
        if (randInt(this.rand, 1, 100) > BREED_ODDS ||
            randInt(this.rand, 1, 100) > CONCEIVE_ODDS) continue;
        const male = males[randInt(this.rand, 0, males.length - 1)]!;
        female.pregnant = { since: this.aquarium.minutes, father: male.id };
      }
    }
  }

  private setState(f: Fish, s: FishState): void {
    if (f.state !== s) {
      f.state = s;
      f.stateTicks = 0;
    }
  }

  /** The pellet this fish goes for this tick, if any. */
  private foodFor(f: Fish): Food | null {
    if (f.hunger <= HUNGER_SNACK || this.waterQuality <= QUALITY_SEEK)
      return null;
    // A hungry fish goes looking, and weighs the roll; a peckish one
    // only snaps up whatever drifts within reach.
    if (f.hunger > HUNGER_SEEK) return this.nearestFood(f, ROLL_COST);
    const food = this.nearestFood(f);
    if (!food) return null;
    const dx = food.x - f.x, dy = food.y - f.y;
    return dx * dx + dy * dy < NOTICE_DIST * NOTICE_DIST ? food : null;
  }

  /** The closest pellet, counting `rollCost` extra px for one more than
   * TURN_SLACK behind the fish. An exact tie keeps the earlier pellet. */
  private nearestFood(f: Fish, rollCost = 0): Food | null {
    let best: Food | null = null;
    let bd = Infinity;
    for (const fd of this.food) {
      if (fd.eaten) continue;
      const dx = fd.x - f.x, dy = fd.y - f.y;
      const behind = -dx * f.facing > TURN_SLACK;
      const d = Math.sqrt(dx * dx + dy * dy) + (behind ? rollCost : 0);
      if (d < bd) { bd = d; best = fd; }
    }
    return best;
  }
}
