/**
 * Keyboard focus containment for the modal overlays (the add-on
 * browser over the tank, the About and Shortcuts document windows).
 *
 * A modal overlay covers the page but the page behind it stays in the
 * Tab order, so without help Tab walks out from under the overlay and
 * the keyboard user is left typing into the tank. These helpers keep
 * Tab cycling inside the overlay and hand focus back to whatever
 * opened it when the overlay closes.
 */

const FOCUSABLE =
  'button, input, select, textarea, a[href], [tabindex]';

/**
 * The visible, enabled focus stops inside `root`, in document order.
 * Osmium's window boxes carry tabIndex -1 on purpose (OS 8 boxes take
 * no keyboard focus), so the tabIndex >= 0 filter leaves them out;
 * hidden and disabled controls are skipped too.
 */
export function focusStops(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) =>
    el.tabIndex >= 0 && !el.hasAttribute("disabled") &&
    !el.closest("[hidden]") && el.getClientRects().length > 0);
}

/**
 * Keep Tab inside `root` while `isOpen()` holds. Listens on window so
 * it runs after the target's own handlers: anything that already
 * consumed the key — an alert above the overlay, an open pop-up menu
 * (osmium-ui menus stop propagation outright), a field's own Escape —
 * is left alone via defaultPrevented, and an open alert scrim owns the
 * keyboard whatever the focus state. Returns a detach function.
 */
export function trapTab(root: HTMLElement,
                        isOpen: () => boolean): () => void {
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== "Tab" || e.defaultPrevented || !isOpen()) return;
    if (document.querySelector(".alertscrim")) return;
    const stops = focusStops(root);
    e.preventDefault();
    if (!stops.length) return;
    const i = stops.indexOf(document.activeElement as HTMLElement);
    const next = e.shiftKey
      ? (i <= 0 ? stops.length - 1 : i - 1)
      : (i < 0 || i === stops.length - 1 ? 0 : i + 1);
    stops[next]!.focus({ preventScroll: true });
  };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}

/**
 * Remember what to focus when an overlay closes. capture() runs while
 * the opener still holds focus (before the overlay takes it);
 * restore() focuses it again if it is still on the page and visible —
 * a menu title that has since closed, say, is skipped rather than
 * dropping focus on the body.
 */
export function focusReturn(): { capture(): void; restore(): void } {
  let opener: HTMLElement | null = null;
  return {
    capture(): void {
      const el = document.activeElement;
      opener = el instanceof HTMLElement && el !== document.body ? el : null;
    },
    restore(): void {
      const el = opener;
      opener = null;
      if (el && el.isConnected && el.getClientRects().length > 0)
        el.focus({ preventScroll: true });
    },
  };
}
