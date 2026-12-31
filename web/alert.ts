// Mac OS 8 alerts over the tank page. Osmium UI has no alert window,
// so this builds one from its pieces: the modal dialog frame (black
// outline, raised bevel, inset bevel, var(--osm-dialog) face) drawn by
// app.css, a 32 x 32 note or caution icon registered as an Osmium
// sprite, Charcoal 12 text, Osmium push buttons with the default ring,
// an optional Osmium progress bar, and Return/Escape through one
// page-owned keydown listener (dispatchKeys below) — bindDialogKeys
// added a window listener per button set that was never removed.
// A transparent scrim over the whole page swallows
// presses while the alert is up, the way a modal alert holds the Mac.
import { pushButton, registerSprites } from "osmium-ui";
import { ALERT_ICONS, ALERT_PALETTE } from "./icons.js";

export type AlertIcon = "note" | "caution";

export interface AlertButton {
  title: string;
  /** The default button: drawn with the ring, pressed by Return. */
  default?: true;
  /** Pressed by Escape and Command-period. */
  cancel?: true;
  /** Runs on the press. Omitted, the button closes the alert; given,
   * the action decides (close it, or update it into the next step). */
  action?: (alert: Alert) => void;
}

export interface AlertSpec {
  icon: AlertIcon;
  text: string;
  /** Left to right; Mac OS 8 puts the default button rightmost. */
  buttons: readonly AlertButton[];
  /** 0 to 1 shows a progress bar under the text; omitted, none. */
  progress?: number;
  /** A one-line text field under the text, focused with its value
   * selected; omitted, none. Return in it presses the default button
   * and Escape the cancel one. Read what was typed from `value`. */
  field?: AlertField;
  /** Where the alert places itself: a rect, or null for the whole
   * viewport. Omitted, the host's wired bounds apply (the tank page
   * puts alerts on the machine's screen). For alerts too long for
   * that desktop, such as the sit report in a small window. */
  bounds?: AlertBox | null;
}

export interface AlertField {
  value: string;
  /** Its accessible name: the alert text says what to type. */
  label: string;
  placeholder?: string;
  maxLength?: number;
}

export interface Alert {
  /** Replace the icon, text, buttons and progress in place. */
  update(spec: AlertSpec): void;
  /** Change only the text and the progress bar: the buttons and their
   * keys stay, so a download's ticks don't rebuild its Stop button. */
  progress(text: string, value: number): void;
  close(): void;
  readonly isOpen: boolean;
  /** The text field's contents; "" when the alert has none. */
  readonly value: string;
}

/** Widest alert, as wide as Mac OS 8's standard alerts. */
const MAX_W = 340;
/** Room kept between the alert and the page edges. */
const EDGE = 8;
/** Narrowest alert that still reads as a dialog. Beside the 32 px
 * icon and its gap the text gets about 20 characters a line; under
 * that a message breaks mid-word and runs down a tall strip, and in a
 * short window its buttons drop below the bottom edge. */
export const MIN_ALERT_W = 200;

/** The rectangle an alert is placed inside: the whole viewport, or —
 * where the host provides one that is roomy enough (alertBoxIn) — the
 * tank's "desktop", the screen rect inside the machine case. */
export interface AlertBox {
  left: number; top: number; width: number; height: number;
}

/** Alert width for a viewport `vw` wide: the standard width, narrowed
 * to fit small windows (the Mac Plus tank window is 330 wide). */
export function alertWidth(vw: number): number {
  return Math.max(0, Math.min(MAX_W, Math.floor(vw) - 2 * EDGE));
}

/** The box an alert places itself in: the spec's own bounds when it
 * carries any (null meaning the whole viewport), else the host's
 * wired bounds, else the viewport. */
export function alertBoxFor(spec: AlertBox | null | undefined,
                            hosted: AlertBox | null,
                            vw: number, vh: number): AlertBox {
  const b = spec === undefined ? hosted : spec;
  return b ?? { left: 0, top: 0, width: vw, height: vh };
}

/** Where an alert w x h goes inside box `b`: centered across, and a
 * third of the leftover height above it (the Dialog Manager's alert
 * position), never nearer than EDGE to the box's top, never left of
 * it, and on whole pixels (a fractional box origin is floored) so the
 * bitmap text stays crisp. */
export function alertOriginIn(b: AlertBox, w: number, h: number):
    { left: number; top: number } {
  return {
    left: Math.floor(b.left) + Math.max(0, Math.floor((b.width - w) / 2)),
    top: Math.floor(b.top) +
      Math.max(EDGE, Math.floor((b.height - h) / 3)),
  };
}

/** The box alerts go in when the host offers a desktop `screen` (the
 * machine case's screen rect): that box while a MIN_ALERT_W alert fits
 * in it with EDGE to spare, else null, the whole viewport. On a screen
 * the dialog sits where a Mac's alerts sat, but a tank shrunk to a desk
 * corner has a screen a hundred-odd pixels across, and a dialog that
 * stays inside it is a column of broken words whose buttons fall out of
 * the window. Over the case, it still fits the window. */
export function alertBoxIn(screen: AlertBox | null): AlertBox | null {
  if (!screen || screen.width <= 0 || screen.height <= 0) return null;
  return alertWidth(screen.width) >= MIN_ALERT_W ? screen : null;
}

/** The rectangle alerts place themselves inside, wired by the host
 * page: the tank page gives its machine case's screen, so an alert
 * sits on the "desktop" the tank lives in instead of overhanging the
 * monitor. Null (the default, and what the client windows use)
 * restores the whole viewport. */
let alertBounds: (() => AlertBox | null) | null = null;
export function setAlertBounds(fn: (() => AlertBox | null) | null): void {
  alertBounds = fn;
}

let registered = false;
/** The open alerts, oldest first. Only the frontmost alert may claim
 * Return and Escape — the one the Dialog Manager would act on. The
 * stack doubles as the open count, so the two can't drift. */
const stack: Alert[] = [];
const frontmost = (): Alert | undefined => stack[stack.length - 1];
/** Each alert's current typing target, or its window without a field.
 * Uncovering a dialog restores its caret without selecting its value
 * again; the getter also follows an update that adds/removes the field. */
const windows = new WeakMap<Alert, () => HTMLElement>();
/** Each alert's current default and cancel buttons. One page-owned
 * keydown listener (below) dispatches Return/Escape to the frontmost
 * alert's buttons — bindDialogKeys added a window listener per button
 * set that was never removed, so every alert left one behind for the
 * whole session. */
const dialogKeys = new WeakMap<Alert, {
  ok: HTMLButtonElement | null;
  cancel: HTMLButtonElement | null;
}>();

// One listener for the page, not one per alert. Mirrors
// bindDialogKeys' guard: keys aimed at inputs, buttons or menus are
// left alone (the alert window's own keydown handler covers those),
// hidden or disconnected buttons do nothing, and only the frontmost
// alert answers.
function dispatchKeys(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.repeat) return;
  const alert = frontmost();
  if (!alert) return;
  const keys = dialogKeys.get(alert);
  if (!keys) return;
  const t = e.target;
  if (t instanceof Element &&
      t.closest("input:not([type=checkbox]):not([type=range]), " +
                "textarea, [contenteditable], button, .osm-menu"))
    return;
  const isOk = e.key === "Enter";
  const isCancel = e.key === "Escape" || (e.metaKey && e.key === ".");
  const b = isOk ? keys.ok : isCancel ? keys.cancel : null;
  if (!b || b.disabled || !b.isConnected ||
      b.getClientRects().length === 0) return;
  e.preventDefault();
  b.classList.add("osm-pressed");
  setTimeout(() => {
    b.classList.remove("osm-pressed");
    if (!b.disabled) b.click();
  }, 133); // FLASH_MS in osmium-ui
}

// Registered when the first alert opens, not at import: this module
// is also imported in Node (welcome.test.ts), where there is no
// window. Once only, however many alerts open over the session.
let keysBound = false;
function ensureKeysBound(): void {
  if (keysBound) return;
  keysBound = true;
  window.addEventListener("keydown", dispatchKeys);
}

/** True while any alert is up: the tank ignores taps meanwhile. */
export function alertOpen(): boolean {
  return stack.length > 0;
}

/** Sound an alert makes when it opens, wired by the host page: the
 * tank page plays the classic alert beep; client windows, which own
 * no audio, keep their silence. Null restores the silent default.
 * Called once per alert, not on in-place updates or progress ticks. */
let alertSound: (() => void) | null = null;
export function setAlertSound(fn: (() => void) | null): void {
  alertSound = fn;
}

/** Where Tab moves focus among `n` buttons from index `i` (-1: none of
 * them), wrapping; -1 when there are no buttons (focus stays on the
 * alert itself). */
export function focusStep(n: number, i: number, back: boolean): number {
  if (n <= 0) return -1;
  if (i < 0) return back ? n - 1 : 0;
  return (i + (back ? -1 : 1) + n) % n;
}

function div(cls: string): HTMLDivElement {
  const e = document.createElement("div");
  e.className = cls;
  return e;
}

export function showAlert(spec: AlertSpec): Alert {
  if (!registered) {
    registerSprites(ALERT_ICONS, ALERT_PALETTE);
    registered = true;
  }
  ensureKeysBound();
  const scrim = div("alertscrim");
  const win = div("alertwin osm-system");
  win.setAttribute("role", "alertdialog");
  win.setAttribute("aria-modal", "true");
  // Focusable itself, so Return and Escape reach bindDialogKeys (it
  // leaves keys aimed at buttons alone) while nothing else is focused.
  win.tabIndex = -1;
  const icon = div("alerticon");
  const text = div("alerttext");
  text.id = `alerttext${Math.random().toString(36).slice(2)}`;
  text.setAttribute("aria-live", "polite"); // progress steps are read out
  // Mac OS alerts have no title; the app is the alert's name and its
  // text the description.
  win.setAttribute("aria-label", "Finsical");
  win.setAttribute("aria-describedby", text.id);
  const bar = div("osm-progress alertprogress");
  bar.setAttribute("role", "progressbar");
  bar.setAttribute("aria-valuemin", "0");
  bar.setAttribute("aria-valuemax", "100");
  const track = div("osm-progress-track");
  track.append(div("osm-progress-fill"));
  bar.append(track);
  const field = document.createElement("input");
  field.type = "text";
  field.className = "alertfield";
  field.spellcheck = false;
  field.autocomplete = "off";
  field.hidden = true;
  const row = div("alertbuttons");
  // The icon, text, field and progress bar scroll together inside
  // .alertbody when the alert is taller than the window; the frame
  // and the buttons stay put, so the default button is always in
  // sight. (I-6: previously .alertwin itself scrolled, taking the
  // bevel and the buttons with it.)
  const body = div("alertbody");
  body.append(icon, text, field, bar);
  win.append(body, row);
  scrim.append(win);

  // Nothing under a modal alert may act: presses outside it are
  // swallowed, and none (inside it either) reaches the page's handler
  // that turns a press on the machine case into a window drag.
  scrim.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    if (e.target === scrim) e.preventDefault();
  });
  for (const type of ["click", "contextmenu"] as const)
    scrim.addEventListener(type, (e) => {
      if (e.target !== scrim) return;
      e.preventDefault();
      e.stopPropagation();
    });

  // Keyboard stays inside the modal alert: Tab cycles its field and
  // buttons (the page behind can't take focus), and Escape cancels even
  // while a button or the field has focus, where bindDialogKeys stands
  // aside. Return in the field presses the default button.
  let okBtn: HTMLButtonElement | null = null;
  let cancelBtn: HTMLButtonElement | null = null;
  win.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement;
    const inField = t === field;
    if (e.key === "Tab") {
      e.preventDefault();
      const stops: HTMLElement[] = [
        ...(field.hidden ? [] : [field]),
        ...Array.from(row.querySelectorAll("button")),
      ];
      const i = stops.indexOf(document.activeElement as HTMLElement);
      const next = focusStep(stops.length, i, e.shiftKey);
      (next < 0 ? win : stops[next]!).focus();
    } else if ((e.key === "Escape" || (e.metaKey && e.key === ".")) &&
               !e.isComposing && (inField || t.closest("button")) &&
               cancelBtn) {
      e.preventDefault();
      cancelBtn.click();
    } else if (e.key === "Enter" && inField && !e.isComposing && okBtn) {
      e.preventDefault();
      okBtn.click();
    }
  });

  let open = true;
  // Bumped by each update: a press meant for a set of buttons that has
  // since been replaced (a second Return inside the first one's button
  // flash) does nothing instead of running the old step again.
  let generation = 0;
  /** The current spec's own placement bounds; undefined while the spec
   * carries none, so the host's wired bounds apply. */
  let specBounds: AlertBox | null | undefined;
  const opener = document.activeElement as HTMLElement | null;
  const setProgress = (value: number | undefined): void => {
    bar.hidden = value === undefined;
    bar.style.setProperty("--osm-value", String(value ?? 0));
    bar.setAttribute("aria-valuenow", String(Math.round((value ?? 0) * 100)));
  };
  const place = () => {
    // Inside the host's desktop when it provides one (the machine's
    // screen rect), else the whole viewport: the modal's scrim still
    // covers the page either way. A spec's own bounds win over both.
    const b = alertBoxFor(specBounds, alertBounds?.() ?? null,
      window.innerWidth, window.innerHeight);
    win.style.width = `${alertWidth(b.width)}px`;
    const o = alertOriginIn(b, win.offsetWidth, win.offsetHeight);
    win.style.left = `${o.left}px`;
    win.style.top = `${o.top}px`;
    // The stylesheet's max-height (100vh - 16px) assumes the alert
    // starts at the viewport's top edge. On the machine screen it
    // starts lower (o.top), so the frame — and the buttons pinned at
    // its bottom, outside the scrolling body — would extend below the
    // viewport and be unreachable. Cap the height by what is actually
    // left below the alert's top, minus EDGE for the bottom margin.
    win.style.maxHeight = `calc(100vh - ${o.top + EDGE}px)`;
  };
  // Text rewraps once the bitmap fonts arrive, and on window resizes.
  const ro = new ResizeObserver(place);

  const alert: Alert = {
    update(s: AlertSpec) {
      specBounds = s.bounds;
      icon.style.backgroundImage = `var(--osm-sprite-alert-${s.icon})`;
      text.textContent = s.text;
      setProgress(s.progress);
      field.hidden = !s.field;
      if (s.field) {
        field.value = s.field.value;
        field.placeholder = s.field.placeholder ?? "";
        field.setAttribute("aria-label", s.field.label);
        if (s.field.maxLength) field.maxLength = s.field.maxLength;
        else field.removeAttribute("maxlength");
      }
      const gen = ++generation;
      const hadFocus = win.contains(document.activeElement);
      row.replaceChildren();
      let ok: HTMLButtonElement | null = null;
      let cancel: HTMLButtonElement | null = null;
      for (const b of s.buttons) {
        const el = document.createElement("button");
        el.className = b.default ? "osm-button osm-default" : "osm-button";
        el.textContent = b.title;
        row.append(el);
        pushButton(el, () => {
          if (!open || gen !== generation) return;
          if (b.action) b.action(alert);
          else alert.close();
        });
        if (b.default) ok = el;
        if (b.cancel) cancel = el;
      }
      okBtn = ok;
      cancelBtn = cancel;
      // A focused button that was just replaced drops focus to the
      // page; hand it back to the alert.
      if (hadFocus && !win.contains(document.activeElement)) win.focus();
      // Store the current buttons for the page-owned keydown listener
      // (dispatchKeys above). Replaced sets go quiet because the old
      // buttons are no longer connected; progress steps carry no
      // buttons and store nothing.
      dialogKeys.set(alert, { ok, cancel });
      if (open) place();
    },
    progress(t: string, value: number) {
      text.textContent = t;
      setProgress(value);
    },
    close() {
      if (!open) return;
      const wasFrontmost = frontmost() === alert;
      open = false;
      const at = stack.indexOf(alert);
      if (at >= 0) stack.splice(at, 1);
      ro.disconnect();
      window.removeEventListener("resize", place);
      scrim.remove();
      // A background progress window must not steal an active control's focus.
      if (!wasFrontmost) return;
      // Closing a stacked alert leaves the one beneath on screen, so
      // hand the keyboard to it rather than dropping focus behind the
      // scrim; with nothing left, restore whatever had it before.
      const below = frontmost();
      if (below) {
        windows.get(below)?.().focus({ preventScroll: true });
      } else if (opener?.isConnected) {
        opener.focus({ preventScroll: true });
      }
    },
    get isOpen() { return open; },
    get value() { return field.hidden ? "" : field.value; },
  };

  stack.push(alert);
  windows.set(alert, () => field.hidden ? win : field);
  // Best-effort by contract: a throwing sound must never abort the
  // alert it belongs to (the tank page's own hook wraps in try/catch
  // too; this guards any other host's).
  try { alertSound?.(); } catch { /* best-effort beep */ }
  document.body.append(scrim);
  alert.update(spec);
  if (field.hidden) win.focus({ preventScroll: true });
  else { field.focus({ preventScroll: true }); field.select(); }
  ro.observe(win);
  window.addEventListener("resize", place);
  return alert;
}
