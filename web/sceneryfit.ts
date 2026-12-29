/**
 * Fit an image and replace a map entry, preserving insertion order.
 *
 * The fit runs FIRST: a throwing fit (corrupt image data) leaves the
 * old entry — and the canvas currently on screen that references it —
 * untouched. Only a successful fit deletes the old entry and inserts
 * the new one at the end (delete-then-set: Map keeps an existing
 * key's insertion position, so re-picks must reinsert to keep key
 * order == install recency).
 *
 * Extracted from pickBackdrop/pickGravel in main.ts so the order
 * guarantee is testable without a DOM.
 */
export function fitThenReplace<K, V, I>(
  map: Map<K, V>,
  key: K,
  img: I,
  fit: (img: I) => V,
): void {
  const fitted = fit(img); // may throw — the old entry stays
  map.delete(key);
  map.set(key, fitted);
}
