/**
 * A Mac OS 8 menu bar for the plain-web shell. The native app has a
 * real menu; in a browser the tank page is the whole desktop, so it
 * gets the desktop's menu bar too — with a clock, the way System 8
 * kept one in the corner. This also fixes the browser's dead end:
 * Preferences and Tank Overview were native-menu-only before.
 */
import { MENU_SEPARATOR, mountMenuBar, pushButton, registerSprites }
  from "osmium-ui";
import { closeDoc, docOpen, showDocWindow } from "./docwin.js";
import { ICON_PALETTE, ICON_SPRITES, MENU_GLYPH } from "./icons.js";
import { inNativeShell } from "./bus.js";
import { clockLabel, msToNextSecond } from "../core/light.js";
import type { Menu } from "osmium-ui";
// The tank page asks whether a document window is open (main.ts).
export { docOpen } from "./docwin.js";

const DONATE_URL = "https://archive.org/donate";
const AZ_ITEM_URL =
  "https://archive.org/details/aquazonewithguppiesandaddons";
/** The Apple-menu slot shows the app's own glyph — a compact Mac with
 * a tank on screen (icons.ts), not anyone else's logo. */
const APPLE_SPRITE = "menu-glyph";

/** The pages the tank opens in windows of their own. */
export type ClientPage = "prefs" | "overview" | "addons" | "stats";
/** Each client page's size, as the app's windows open it
 * (macos/Finsical.swift): its layout is built for that box. */
const CLIENT_SIZES: Readonly<Record<ClientPage, { w: number; h: number }>> = {
  prefs: { w: 565, h: 518 },
  overview: { w: 521, h: 381 },
  addons: { w: 621, h: 441 },
  stats: { w: 380, h: 330 },
};
/** Where a new client window opens, relative to the tank window's top
 * left: a little in and down, the way the Finder staggered windows. */
const CLIENT_OFFSET = { x: 40, y: 60 };
/** Room kept for the title bar a popup adds above its content, so one
 * opened near the bottom doesn't sit under the dock or taskbar. */
const POPUP_CHROME = 40;

/** The window.open features for a client page: a small window of the
 * app's size near the tank, kept on screen. A plain open made a
 * full-size tab that stretched the page and sent the tank's own tab to
 * the background, where the sim and its sound stop. */
export function clientWindowFeatures(page: ClientPage, at: {
  screenX: number; screenY: number; availLeft: number; availTop: number;
  availWidth: number; availHeight: number;
}): string {
  const { w, h } = CLIENT_SIZES[page];
  const clamp = (v: number, lo: number, span: number, size: number) =>
    Math.round(Math.max(lo, Math.min(v, lo + span - size)));
  const left = clamp(at.screenX + CLIENT_OFFSET.x, at.availLeft,
                     at.availWidth, w);
  const top = clamp(at.screenY + CLIENT_OFFSET.y, at.availTop,
                    at.availHeight - POPUP_CHROME, h);
  return `popup,width=${w},height=${h},left=${left},top=${top}`;
}

/** Open (or focus) a client page in a named window: an already-open
 * window keeps its live state instead of reloading, and a window
 * grabbed cross-origin is steered home by writing href (a second
 * window.open can be blocked — one open per gesture in Safari). The
 * first call creates the window, so it carries the features; phones
 * ignore them and open a tab. */
export function openClientWindow(page: ClientPage): void {
  const target = `finsical-${page}`;
  const url = new URL(`${page}.html`, location.href).href;
  const scr = screen as Screen & { availLeft?: number; availTop?: number };
  // Safari has no availLeft/availTop: there a popup stays on the main
  // display even when the tank is on another screen.
  const features = clientWindowFeatures(page, {
    screenX, screenY, availLeft: scr.availLeft ?? 0,
    availTop: scr.availTop ?? 0, availWidth: scr.availWidth,
    availHeight: scr.availHeight,
  });
  const existing = window.open("", target, features);
  // Both opens can return null under a strict popup blocker — leave a
  // trace so the failure isn't silent.
  const open = () => {
    if (!window.open(url, target, features))
      console.warn(`Finsical: could not open the ${page} window — ` +
                   "check the popup blocker");
  };
  try {
    if (existing && !existing.closed &&
        existing.location.pathname.endsWith(`/${page}.html`)) {
      existing.focus();
    } else if (existing && !existing.closed) {
      existing.location.assign(url);
      existing.focus();
    } else {
      open();
    }
  } catch {
    if (existing) {
      existing.location.href = url;
      existing.focus();
    } else {
      open();
    }
  }
}

export interface TankMenuActions {
  feed(): void;
  changeWater(): void;
  toggleAutoFeed(): void;
  importAddons(): void;
  takePicture(): void;
  exportTank(): void;
  importTank(): void;
  /** Tank ▸ Revert to…: the autosave sheet. */
  revertTank(): void;
  toggleCrt(): void;
  degauss(): void;
  toggleLamp(): void;
  toggleMute(): void;
  togglePause(): void;
  toggleNames(): void;
  toggleZen(): void;
  /** The Finder's Clean Up: the fish line up in a grid for a few
   * seconds. A no-op in an empty tank. */
  cleanUp(): void;
  /** Tank > Arrange Decorations: drag plants and accessories along
   * the floor until it is chosen again. */
  toggleArrange(): void;
  toggleScold(): void;
  toggleHints(): void;
  toggleBoot(): void;
  /** F-42: restore the backdrop that was showing before the last
   *  photo drop. No-op when there is nothing to undo. */
  undoBackdrop(): void;
  /** Live state, read each time a menu opens. Osmium's items have no
   * checkmark, so toggles name the action they would take instead,
   * like System 8's Show Balloons / Hide Balloons. */
  state(): { autoFeed: boolean; crtUsable: boolean; crtOn: boolean;
             lampOn: boolean; muted: boolean; paused: boolean;
             zen: boolean; scoldOn: boolean; hintsOn: boolean;
             bootOn: boolean;
             names: boolean; arrange: boolean; autosaves: number;
             hasOldBackdrop: boolean };
}

/** True while a pull-down menu is open — the tank page's bare-key
 * shortcuts stand down so menu browsing doesn't feed the fish. */
export function menuOpen(): boolean {
  return !!document.querySelector(".osm-menu");
}

// ---- About and Shortcuts (shown by web/docwin.ts) ----------------------

function aboutContent(c: HTMLElement): void {
  c.classList.add("dbabout");
  // The compact-Mac-with-tank pane icon at 3x (app.css), from the
  // sprite registered with the bar: it uses Osmium's own colors too.
  const big = document.createElement("div");
  big.className = "dbicon";
  big.setAttribute("aria-hidden", "true");

  const title = document.createElement("div");
  title.className = "dbtitle";
  title.textContent = "Finsical";
  const blurb = document.createElement("div");
  blurb.className = "dbblurb";
  blurb.textContent =
    "A little aquarium for modern computers, in the spirit of the 90s " +
    "classic Aquazone (9003inc). Fish, gravel, plants and sounds " +
    "come from the add-on files you import — none ship with the app.";
  const credit = document.createElement("div");
  credit.className = "dbcredit";
  credit.textContent =
    "Built with help from large language models. Add-ons come from " +
    "the Internet Archive.";

  const foot = document.createElement("div");
  foot.className = "dbfoot";
  const donate = document.createElement("button");
  donate.type = "button";
  donate.className = "osm-button";
  donate.textContent = "Donate…";
  pushButton(donate, () => window.open(DONATE_URL, "_blank", "noopener"));
  const ok = document.createElement("button");
  ok.type = "button";
  ok.className = "osm-button osm-default";
  ok.textContent = "OK";
  pushButton(ok, () => closeDoc());
  foot.append(donate, ok);

  c.append(big, title, blurb, credit, foot);
}

function shortcutsContent(c: HTMLElement): void {
  c.classList.add("dbkeys");
  const rows: readonly (readonly [string, string])[] = [
    ["F", "Feed the fish"],
    ["L", "Switch the lamp off or on"],
    ["M", "Mute or unmute the sound"],
    ["P", "Pause or resume the tank"],
    ["C", "Toggle the CRT effect"],
    ["N", "Show or hide every fish's name"],
    ["J", "Shine a laser dot for the fish to chase"],
    ["S", "Open Tank Stats"],
    ["T", "Read the thermometer strip"],
    ["⌘I / Ctrl-I", "Import add-ons"],
    ["Esc", "Close the front window"],
    ["Feed", "Click above the waterline"],
    ["Tap", "Click in the water"],
    ["Get Info", "Alt/Option-click a fish, press I (again for the next), or touch and hold it"],
    ["Arrange", "Tank menu, then drag a plant"],
    ["Import", "Drop fish, scenery or sounds"],
  ];
  for (const [key, what] of rows) {
    const row = document.createElement("div");
    row.className = "dbkeyrow";
    const k = document.createElement("span");
    k.className = "dbkey";
    k.textContent = key;
    const w = document.createElement("span");
    w.textContent = what;
    row.append(k, w);
    c.append(row);
  }
  const ok = document.createElement("button");
  ok.type = "button";
  ok.className = "osm-button osm-default";
  ok.textContent = "OK";
  pushButton(ok, () => closeDoc());
  c.append(ok);
}

// ---- the bar -----------------------------------------------------------

/** The System 8 clock, right-aligned in the bar ("3:42 PM"). */
function mountClock(bar: HTMLElement): () => void {
  const el = document.createElement("span");
  el.className = "mbclock";
  el.setAttribute("aria-hidden", "true");
  bar.append(el);
  const paint = () => {
    const d = new Date();
    el.textContent = clockLabel(d.getHours(), d.getMinutes());
  };
  paint();
  // Repaint on each wall-clock second, not every 1000 ms from mount: the
  // minute rolls over on the second instead of up to a second late, and
  // the first tick after the Mac sleeps (timers pause during sleep) fires
  // at once on wake. The paint is a cheap textContent write.
  let t: ReturnType<typeof setTimeout>;
  const tick = (): void => {
    paint();
    t = setTimeout(tick, msToNextSecond(Date.now()));
  };
  tick();
  // Background tabs throttle timers to ~1/min — snap the clock back to
  // now the moment the page shows again.
  const vis = () => { if (!document.hidden) paint(); };
  document.addEventListener("visibilitychange", vis);
  return () => {
    clearTimeout(t);
    el.remove();
    document.removeEventListener("visibilitychange", vis);
  };
}

/** Mount the menu bar along the top of the browser page. A no-op
 * inside the native shell (the app's own menu takes over). Returns a
 * teardown so tests can unmount. */
export function mountTankMenuBar(a: TankMenuActions): (() => void) | null {
  if (inNativeShell()) return null;
  registerSprites({ ...ICON_SPRITES, [APPLE_SPRITE]: MENU_GLYPH },
                  ICON_PALETTE);
  const bar = document.createElement("div");
  bar.id = "menubar";
  const menus: readonly Menu[] = [
    {
      title: "Finsical", icon: APPLE_SPRITE,
      items: () => [
        { title: "About Finsical…",
          action: () => showDocWindow("About Finsical", aboutContent) },
        MENU_SEPARATOR,
        { title: "Support the Internet Archive…",
          action: () => window.open(DONATE_URL, "_blank", "noopener") },
      ],
    },
    {
      title: "Tank",
      items: () => {
        const s = a.state();
        return [
          { title: "Feed Fish", action: a.feed },
          { title: "Change Water", action: a.changeWater },
          { title: s.autoFeed ? "Turn Auto-Feeder Off"
                             : "Turn Auto-Feeder On",
            action: a.toggleAutoFeed },
          MENU_SEPARATOR,
          { title: s.paused ? "Resume Simulation" : "Pause Simulation",
            action: a.togglePause },
          { title: s.lampOn ? "Turn Lamp Off" : "Turn Lamp On",
            action: a.toggleLamp },
          { title: s.muted ? "Unmute Sound" : "Mute Sound",
            action: a.toggleMute },
          { title: s.scoldOn ? "Turn Tap Sign Off" : "Turn Tap Sign On",
            action: a.toggleScold },
          { title: s.hintsOn ? "Turn Hints Off" : "Turn Hints On",
            action: a.toggleHints },
          { title: s.bootOn ? "Turn Startup Screen Off"
                            : "Turn Startup Screen On",
            action: a.toggleBoot },
          // Dimmed (no action) where the page has no usable WebGL.
          { title: s.crtOn ? "Turn CRT Effect Off" : "Turn CRT Effect On",
            ...(s.crtUsable ? { action: a.toggleCrt } : {}) },
          // Dimmed while the tube is off or dead — nothing to degauss.
          { title: "Degauss",
            ...(s.crtOn && s.crtUsable ? { action: a.degauss } : {}) },
          MENU_SEPARATOR,
          { title: s.names ? "Hide Fish Names" : "Show Fish Names",
            action: a.toggleNames },
          { title: s.zen ? "Leave Zen Mode" : "Enter Zen Mode",
            action: a.toggleZen },
          { title: "Clean Up", action: a.cleanUp },
          { title: s.arrange ? "Stop Arranging" : "Arrange Decorations",
            action: a.toggleArrange },
          MENU_SEPARATOR,
          { title: "Take a Picture", action: a.takePicture },
          // F-42: dimmed when no photo backdrop was dropped this session.
          { title: "Use the Old Backdrop",
            ...(s.hasOldBackdrop ? { action: a.undoBackdrop } : {}) },
          { title: "Export Tank…", action: a.exportTank },
          { title: "Import Tank…", action: a.importTank },
          // Dimmed (no action) while the autosave ring is empty.
          { title: "Revert to…",
            ...(s.autosaves > 0 ? { action: a.revertTank } : {}) },
          { title: "Import Add-ons…", action: a.importAddons },
        ];
      },
    },
    {
      title: "Window",
      items: () => [
        { title: "Preferences…", action: () => openClientWindow("prefs") },
        { title: "Tank Overview…",
          action: () => openClientWindow("overview") },
        { title: "Tank Stats…", action: () => openClientWindow("stats") },
      ],
    },
    {
      title: "Help",
      items: () => [
        { title: "Shortcuts…",
          action: () => showDocWindow("Shortcuts", shortcutsContent) },
        { title: "Aquazone, the original…",
          action: () => window.open(AZ_ITEM_URL, "_blank", "noopener") },
      ],
    },
  ];
  mountMenuBar(bar, menus);
  const stopClock = mountClock(bar);
  document.body.append(bar);
  return () => { closeDoc(); stopClock(); bar.remove(); };
}
