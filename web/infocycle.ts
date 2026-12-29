/**
 * Which fish a keyboard Get Info press shows next.
 *
 * Bare I opens the Get Info card without a mouse (Alt-click's
 * keyboard equivalent): each press shows the next fish in the tank,
 * wrapping at the end, so a keyboard user can walk the whole tank.
 * Pure, so vitest pins the walk; main.ts only wires the key.
 */

/**
 * The id of the fish to show next, or null when the tank holds none.
 * `current` is the fish the card shows now (or showed last): the next
 * fish in tank order after it, wrapping to the first at the end. A
 * `current` that is null or no longer in the tank (removed while the
 * card was open) starts the walk at the first fish.
 */
export function nextInfoFish(ids: readonly number[],
                             current: number | null): number | null {
  if (ids.length === 0) return null;
  const at = current === null ? -1 : ids.indexOf(current);
  return ids[(at + 1) % ids.length]!;
}
