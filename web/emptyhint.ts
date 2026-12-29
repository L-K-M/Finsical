/**
 * The empty-tank hint: a quiet line on the glass for a keeper whose
 * tank holds no fish and who has never added a real one. Placeholder
 * fish arrive on their own, so they don't count as knowing how to
 * stock the tank; once a real fish (one with a species or a pack) has
 * been in the tank, the hint is earned and never returns.
 */

/** The hint text, in the program's voice, naming the next step.
 *  Kept short so it wraps to at most a few lines even at 340x330. */
export const EMPTY_HINT_TEXT =
  "Tank is empty. Drop an .fsh file here, or use Tank > Import Add-ons.";

/** Whether the hint should show: the tank holds no fish, and no real
 * fish has ever been in it since the hint was last relevant.
 * `everHadRealFish` is persisted by the caller (localStorage) so the
 * hint never returns for a tank that had fish once. */
export function emptyHintVisible(fishCount: number,
                                 everHadRealFish: boolean): boolean {
  return fishCount === 0 && !everHadRealFish;
}

/** Whether a fish is a real (non-placeholder) one: placeholders have
 * neither a species nor a pack — they are the stand-ins a fresh tank
 * starts with. */
export function isRealFish(f: { species?: string; pack?: string }): boolean {
  return !!(f.species || f.pack !== undefined);
}
