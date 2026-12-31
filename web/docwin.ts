// Little document windows over a page: About and Shortcuts on the tank
// page (web/menubar.ts), the fish diary on Tank Stats (web/stats.ts).
// A centered, closable Osmium window over a click-away layer, in the
// same visual family as the add-on browser's overlay. One at a time,
// like the OS: a second request leaves the open window where it is.
// A page asks docOpen() to stand its bare keys and hover tips down
// while one is open, as they do for an open menu.

import { mountWindow } from "osmium-ui";
import { focusReturn, trapTab } from "./focustrap.js";

/** The open document window, if any — one at a time, like the OS. */
let docWin: HTMLElement | null = null;

/** Runs when the open document window has closed, to put the keyboard
 *  back where the window took it from. */
let docClosed: (() => void) | null = null;

/** True while a document window (About, Shortcuts, the diary) is open
 *  — bare keys stand down behind its overlay, as they do for open
 *  menus. */
export function docOpen(): boolean {
  return docWin !== null;
}

/** Show a centered, closable Osmium window over a click-away layer,
 *  titled `title`, with the content `build` appends to its document
 *  area. A window that is already open stays: the request does
 *  nothing. `onClosed` runs once the window has gone. */
export function showDocWindow(title: string,
                              build: (content: HTMLElement) => void,
                              onClosed?: () => void): void {
  if (docWin) return; // already open — leave it where it is
  const ov = document.createElement("div");
  ov.className = "ov";
  const win = document.createElement("div");
  win.className = "iwin dbwin";
  ov.append(win);
  const { content } = mountWindow(win, {
    title,
    onClose: dismiss,
    onDrag: (e) => dragDoc(win, e),
  });
  content.classList.add("dbdoc");
  build(content);
  document.body.append(ov);
  placeDoc(win);
  // Content that measures itself only once it is in the page (the
  // diary's date column) grows the window after that; settle its place
  // again before the window is first painted.
  requestAnimationFrame(() => { if (docWin === win) placeDoc(win); });

  const onResize = () => placeDoc(win);
  const onBackdrop = (e: Event) => { if (e.target === ov) dismiss(); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !e.defaultPrevented) {
      dismiss();
      e.preventDefault();
    }
  };
  window.addEventListener("resize", onResize);
  ov.addEventListener("pointerdown", onBackdrop);
  window.addEventListener("keydown", onKey);

  // Tab cycles inside the window while it is up, and closing hands
  // focus back to whatever opened it (web/focustrap.ts).
  const returnFocus = focusReturn();
  returnFocus.capture();
  const detachTrap = trapTab(win, () => docWin === win);

  function dismiss(): void {
    window.removeEventListener("resize", onResize);
    ov.removeEventListener("pointerdown", onBackdrop);
    window.removeEventListener("keydown", onKey);
    detachTrap();
    ov.remove();
    docWin = null;
    returnFocus.restore();
    const closed = docClosed;
    docClosed = null;
    closed?.();
  }
  docWin = win;
  docClosed = onClosed ?? null;
  // A short window scrolls; begin at the document's heading while
  // leaving Return on its default button.
  content.querySelector<HTMLElement>(".osm-default")?.focus({ preventScroll: true });
}

/** Close the open document window through its close box (a no-op when
 *  none is open), so the window's own teardown runs. */
export function closeDoc(): void {
  (docWin?.querySelector(".osm-close") as HTMLElement | null)?.click();
}

/** The menu bar's box height, so windows clear its hit areas on touch
 *  screens (the bar box grows there, app.css) — a no-op while the bar
 *  is the plain 20px strip or absent (native shell, zen). */
function barBoxH(): number {
  return document.getElementById("menubar")?.offsetHeight ?? 0;
}

/** Drag a document window by its title bar, whole pixels, kept on
 * screen (same clamps as the add-on overlay's drag). */
function dragDoc(win: HTMLElement, e: PointerEvent): void {
  e.preventDefault();
  const r = win.getBoundingClientRect();
  const dx = e.clientX - r.left, dy = e.clientY - r.top;
  const minTop = Math.max(24, barBoxH() + 4);
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return;
    const x = Math.round(Math.min(window.innerWidth - 40,
      Math.max(40 - r.width, ev.clientX - dx)));
    const y = Math.round(Math.min(window.innerHeight - 20,
      Math.max(minTop, ev.clientY - dy)));
    win.style.left = `${x}px`;
    win.style.top = `${y}px`;
  };
  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}
function placeDoc(win: HTMLElement): void {
  const w = win.offsetWidth, h = win.offsetHeight;
  win.style.left =
    `${Math.max(8, Math.floor((window.innerWidth - w) / 2))}px`;
  win.style.top =
    `${Math.max(Math.max(28, barBoxH() + 8),
                Math.floor((window.innerHeight - h) / 2))}px`;
}
