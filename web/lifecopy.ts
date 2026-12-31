/**
 * Wording for the life model: the event notices the original showed
 * (STR# 20005 "A fish has died.", 20008 "A fish is sick.", 20014 "A
 * fish has recovered."), and the condition labels Overview, Get Info
 * and the hover tip share. Pure, so vitest can pin the text.
 */
import { DISEASES } from "../core/aquarium/disease.js";
import { CAUSES } from "../core/aquarium/life.js";
import type { AquariumEvent } from "../core/aquarium/aquarium.js";

export function diseaseName(i: number): string {
  return DISEASES[i]?.name ?? "an unknown disease";
}

export function causeName(i: number): string {
  return CAUSES[i] || "Unknown";
}

/** One line per event, naming the fish. The feeder's "feed" event carries
 * no notice — the view answers it with pellets, not a dialog. */
export function eventText(e: Exclude<AquariumEvent, { kind: "feed" }>,
                          fish: string): string {
  switch (e.kind) {
    case "died": return `${fish} has died. Cause: ${causeName(e.cause)}.`;
    case "sick": return `${fish} is sick with ${diseaseName(e.disease)}.`;
    case "recovered":
      return `${fish} has recovered from ${diseaseName(e.disease)}.`;
  }
}

/** Several events as one notice: the first few lines, then a count. */
export function noticeText(lines: readonly string[], max = 4): string {
  if (lines.length <= max) return lines.join("\n");
  const more = lines.length - max;
  return [...lines.slice(0, max),
          `…and ${more} more event${more === 1 ? "" : "s"}.`].join("\n");
}

/** A fish's condition as the bus carries it. */
export interface Condition {
  health?: number;
  sick?: number | null;
  dead?: number | null;
  /** Age in simulated minutes, and the species' life span. When both
   *  are present and age is past 80% of the span, low health reads
   *  "Old" instead of "Weak" — the owner should not go looking for
   *  a water problem that isn't there. */
  age?: number;
  lifeSpan?: number;
}

/** Health below which a living, unsick fish reads as "Weak" — a
 * warning band before the species' sickness threshold (DEFAULT_CARE
 * sets that at 25). */
export const WEAK_HEALTH = 30;

/** True when a living fish is below the weak threshold but not yet
 * sick or dead — the Overview and the hover tip surface this as a
 * warning, where conditionLabel alone would say "Healthy". */
export function isWeak(c: Condition): boolean {
  return typeof c.dead !== "number" && typeof c.sick !== "number" &&
    typeof c.health === "number" && Number.isFinite(c.health) &&
    c.health < WEAK_HEALTH;
}

/** "Healthy", "Weak", "Old", "Sick: White Spot", "Dead: Starvation". */
export function conditionLabel(c: Condition): string {
  if (typeof c.dead === "number") return `Dead: ${causeName(c.dead)}`;
  if (typeof c.sick === "number") return `Sick: ${diseaseName(c.sick)}`;
  if (typeof c.health === "number" && c.health < WEAK_HEALTH) {
    // Past 80% of the life span, label age without assuming a cause.
    // vitalityAt peaks at 0.8 × lifeSpan, then declines; old-age damage
    // itself starts at 100%. The 80% threshold catches the decline.
    if (typeof c.age === "number" && typeof c.lifeSpan === "number" &&
        c.lifeSpan > 0 && c.age > c.lifeSpan * 0.8)
      return "Old";
    return "Weak";
  }
  return "Healthy";
}

/** The Get Info card's mood line. A body shows nothing — the health
 * line already carries "Dead: <cause>", and repeating "Dead" under it
 * was redundant. A sick fish shows its disease; a healthy one its
 * swim state, passed in by the caller (the state labels live with the
 * Overview's column). */
export function moodLine(c: Condition, swimState: string): string {
  if (typeof c.dead === "number") return "";
  if (typeof c.sick === "number" || isWeak(c)) return conditionLabel(c);
  return swimState;
}
