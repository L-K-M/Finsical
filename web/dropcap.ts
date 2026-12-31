/**
 * Shared cap on sound records per drop, used by both the tank page
 * (web/main.ts) and the Import Add-ons window (web/addons.ts).
 *
 * A real 'snd ' bank is ~25 records; a folder drop of MP3s is bounded
 * so it can't decode hundreds of files into the tank. The cap lives
 * here so both drop paths enforce the same limit and the capping
 * logic is testable in vitest without a DOM.
 */

/** Maximum sound records accepted from one drop. */
export const DROP_SOUNDS_MAX = 64;

export interface SoundDropCap<T> {
  /** The records within the cap, in their original order. */
  kept: T[];
  /** How many records fell past the cap. */
  skipped: number;
}

/**
 * Apply the per-drop sound cap to a list of decoded records. Returns
 * the records within the cap and the count of those past it. Pure:
 * same input always gives the same output, easy to test.
 */
export function capSoundDrop<T>(records: readonly T[]): SoundDropCap<T> {
  if (records.length <= DROP_SOUNDS_MAX)
    return { kept: [...records], skipped: 0 };
  return {
    kept: records.slice(0, DROP_SOUNDS_MAX),
    skipped: records.length - DROP_SOUNDS_MAX,
  };
}

/** What Import Tank does when chosen, given tank ownership. */
export type ImportTankDecision = "open-picker" | "view-only-alert";

/**
 * The Import Tank decision as a pure function: a view-only tab cannot
 * import (the change handler would silently drop the pick), so it
 * shows an alert directing the user to the owning window instead of
 * opening the file picker. Testable without a DOM.
 */
export function importTankDecision(tankOwner: boolean): ImportTankDecision {
  return tankOwner ? "open-picker" : "view-only-alert";
}
