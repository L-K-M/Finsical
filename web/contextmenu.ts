/**
 * Shared contextmenu guard for all Finsical windows.
 *
 * Right-click inside a borderless WebKit window surfaces WebKit's
 * generic menu (Reload etc.) — nothing in it applies to a desk
 * accessory, so every window swallows it. Editable fields keep their
 * native Cut/Copy/Paste menu, the way Preferences already did before
 * this guard was shared.
 *
 * The decision lives in `keepsNativeMenu`, which takes a minimal
 * interface instead of an HTMLElement so vitest can test it with mock
 * objects — no DOM environment is configured in this repository.
 */

/** Selector for elements that keep their native right-click menu. */
export const EDITABLE_SELECTOR =
  "input, textarea, select, [contenteditable]";

/** The part of EventTarget the guard needs, so tests can mock it. */
export interface ClosestCapable {
  closest(selector: string): unknown;
}

/**
 * True when a contextmenu event's target sits inside an editable
 * field, which keeps its native Cut/Copy/Paste menu. Returns false
 * for null targets and for targets without a closest method (text
 * nodes, the window itself).
 */
export function keepsNativeMenu(
  target: ClosestCapable | null | undefined,
): boolean {
  if (!target || typeof target.closest !== "function") return false;
  return !!target.closest(EDITABLE_SELECTOR);
}

/**
 * A contextmenu listener that swallows WebKit's generic menu
 * everywhere except inside editable fields. Pass directly to
 * `window.addEventListener("contextmenu", swallowContextMenu)`.
 */
export function swallowContextMenu(e: Event): void {
  if (keepsNativeMenu(e.target as ClosestCapable | null)) return;
  e.preventDefault();
}
