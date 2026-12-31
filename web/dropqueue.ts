/**
 * Order and outcome rules for the tank's drop handler (web/main.ts).
 * They are kept apart from the page so they can be tested without a
 * DOM: what happens when a second file set is dropped while the first
 * is still being read, and what a drop that got nowhere says.
 */

/** Drops run one at a time, in the order they arrived: a second drop
 *  waits for the first one's reads and decodes instead of cancelling
 *  them, so neither pack is lost. A drop that fails must not stall the
 *  next one, so the chain keeps a copy of the outcome that can never
 *  reject and hands each caller its own. */
export function createDropQueue():
    (run: () => Promise<void>) => Promise<void> {
  let chain: Promise<void> = Promise.resolve();
  return (run) => {
    const next = chain.then(run);
    chain = next.catch(() => {});
    return next;
  };
}

/** Whether a drop that has said nothing yet reports its files as
 *  unusable. Abandoned work is no bad file: a decode that Empty Tank
 *  cancelled, or a pack the tank was emptied under, leaves the chip
 *  silent instead of blaming the file. */
export function reportsUnusableFiles(notes: number, abandoned: number):
    boolean {
  return notes === 0 && abandoned === 0;
}
