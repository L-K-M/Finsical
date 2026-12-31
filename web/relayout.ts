/**
 * Watch an element's box and call `fn` when it changes.
 *
 * The window resize event fires before the element's clientWidth and
 * clientHeight have finished updating — the browser dispatches it as
 * soon as the viewport changes, while the element's box settles a
 * frame later. A layout computed from the window resize event alone
 * therefore reads mid-transition dimensions and stays wrong until the
 * next resize. A ResizeObserver fires after the element's box has
 * actually changed, so the callback reads settled values.
 *
 * Used by layoutMachine in web/main.ts: without this, resizing the
 * window leaves the case sized for the old viewport until the user
 * resizes again.
 */
export function watchElementSize(el: Element, fn: () => void): void {
  if (typeof ResizeObserver === "undefined") return;
  new ResizeObserver(() => fn()).observe(el);
}
