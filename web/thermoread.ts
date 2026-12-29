/**
 * The thermometer strip's reading for ears and keyboards: what the
 * hover tip shows, plus the ideal temperature range in words. Pure, so
 * vitest pins the words; main.ts wires the bare key and the long press
 * to them.
 *
 * The ideal band is the intersection of the living fish's species'
 * ideal ranges — the same band care's #565 draws as a bracket on the
 * strip (sharedTempBand in thermometer.ts). It is computed here as well
 * so the reading can speak it; when both changes land, one helper
 * should serve both (noted in the PR description).
 */

import { thermoTip } from "./thermometer.js";

/** One fish's contribution to the shared ideal band. */
export interface BandFish {
  /** Set when the fish is dead (f.life?.dead); dead fish need nothing. */
  dead?: unknown;
  /** Its species' ideal range, °C. */
  min: number;
  max: number;
}

/** The ideal range all living fish share, or why there is none. */
export type IdealBand =
  | { kind: "shared"; min: number; max: number }
  | { kind: "no-fish" }
  | { kind: "disjoint" };

/** The ideal range all living fish share: the intersection of their
 * species' ideal ranges. No living fish, or ranges that do not
 * overlap, give no band. */
export function idealBand(fish: readonly BandFish[]): IdealBand {
  const living = fish.filter((f) => !f.dead);
  if (living.length === 0) return { kind: "no-fish" };
  let min = -Infinity, max = Infinity;
  for (const f of living) {
    min = Math.max(min, f.min);
    max = Math.min(max, f.max);
  }
  return min <= max
    ? { kind: "shared", min, max }
    : { kind: "disjoint" };
}

/** A temperature as words: whole degrees carry no decimal. */
export function tempWords(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

/** The strip's reading in words: the water (and the heater's setting
 * when it has not reached it yet), then the ideal range for the fish
 * here — or why there is none. */
export function thermoReading(water: number, heater: number,
                              band: IdealBand): string {
  const base = thermoTip(water, heater);
  switch (band.kind) {
    case "shared":
      return `${base}. Ideal for your fish: ` +
        `${tempWords(band.min)} to ${tempWords(band.max)} °C.`;
    case "no-fish":
      return `${base}. No fish live in the tank.`;
    case "disjoint":
      return `${base}. No single ideal range suits all your fish.`;
  }
}

/** How long a press on the strip must be held to count as a long
 * press, ms — the same figure #535 uses for Get Info on the water. */
export const THERMO_PRESS_MS = 500;
/** How far a press may drift before it was a drag, not a press, px. */
export const THERMO_MOVE_PX = 10;
