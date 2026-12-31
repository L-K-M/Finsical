import { openBus } from "./bus.js";
import { CRT_DEFAULTS, CRT_MASKS, CRT_PRESETS, presetTube,
         sanitizeCrtConfig } from "./crt.js";
import { MACHINES, previewMarkup, savedMachineId }
  from "./machines.js";
import type { CrtConfig, CrtLevel, CrtMask, CrtPreset } from "./crt.js";
import { centerText, hostWindow, installOsmium, mountList, mountPopup,
         pushButton, registerSprites, setEnabled, trackHighlight,
         trackPress } from "osmium-ui";
import { swallowContextMenu } from "./contextmenu.js";
import { ICON_PALETTE, ICON_SPRITES } from "./icons.js";
import { hourLabel, LIGHTING_DEFAULTS, sanitizeLighting }
  from "../core/light.js";
import type { Lighting, LightMode } from "../core/light.js";
import { SOUND_DEFAULTS, sanitizeSoundConfig } from "./audio.js";
import type { SoundConfig } from "./audio.js";
import { EFFECTS_DEFAULTS, sanitizeEffects } from "./effects.js";
import type { EffectsConfig } from "./effects.js";
import { positionText, tubeCaption } from "./caption.js";

// Preferences window: a Mac OS 8 control panel with six panes: the
// machine case, the CRT tube effect, the monitor's picture controls,
// the tank's drawn extras, its lighting and its sound. The tank page
// owns persistence and rendering: this page renders the state it
// pushes back (op:"state" carries `crt`, `machine`, `effects`,
// `lighting` and `sound` snapshots) and posts intents: crtEnabled,
// crtConfig, machine, effectsConfig, lighting, soundConfig.

// A file dropped on this window must not navigate it to the file —
// only the tank page and the Add-ons window accept drops.
window.addEventListener("dragover", (e) => {
  e.preventDefault();
  // Reject file drops with the OS "no drop" cursor instead of a copy cursor.
  if (e.dataTransfer?.types.includes("Files"))
    e.dataTransfer.dropEffect = "none";
});
window.addEventListener("drop", (e) => e.preventDefault());

interface SliderSpec {
  key: CrtLevel;
  label: string;
  /** Captions under the slider's two ends. */
  ends: readonly [string, string];
  blurb: string;
  /** Value label — defaults to a plain percentage. Mid-centered
   * controls (brightness, trims) show a signed offset instead. */
  fmt?: (v: number) => string;
  /** A pop-up drawn in place of the slider's caption, for a choice
   * that belongs with it (the mask type over the mask's strength). */
  titlePopup?: "mask";
}
const pct = (v: number): string => `${Math.round(v * 100)}%`;
const offset = (v: number): string => {
  const d = Math.round((v - 0.5) * 200);
  return d === 0 ? "0" : `${d > 0 ? "+" : ""}${d}`;
};

// Position pots name the shift direction in the same words as their
// end captions, so the ends feed both.
const HPOS_ENDS = ["Left", "Right"] as const;
const VPOS_ENDS = ["Down", "Up"] as const;

const SPECS: SliderSpec[] = [
  { key: "scanlines", label: "Scanlines", ends: ["Off", "Deep"],
    blurb: "Dark gaps between the picture's rows. The beam swells on " +
      "bright colors, so the lines show in the shadows, melt into the " +
      "highlights, and fade out on very small pictures." },
  { key: "softening", label: "Softening", ends: ["Sharp", "Soft"],
    blurb: "A tube's beam smears color along each scan, never between " +
      "rows — horizontal edges soften while the scanlines stay crisp." },
  { key: "misconvergence", label: "Misconvergence",
    ends: ["Aligned", "Drifting"],
    blurb: "Real tubes never converge perfectly — the red and blue " +
      "beams drift apart toward the screen edges, leaving faint color " +
      "fringes on bright shapes." },
  { key: "bloom", label: "Bloom", ends: ["Off", "Glowing"],
    blurb: "Phosphors bleed light, so bright colors spill a little " +
      "into neighboring pixels." },
  { key: "overdrive", label: "Bright-color boost", ends: ["Off", "Hot"],
    blurb: "Phosphors overdrive on bright input — vivid colors glow " +
      "hotter than a flat panel shows them." },
  { key: "grille", label: "Phosphor mask", ends: ["Off", "Visible"],
    titlePopup: "mask",
    blurb: "How strongly the tube's fine red, green and blue phosphor " +
      "pattern shows. Pick the pattern in the pop-up above." },
  { key: "curvature", label: "Screen curvature", ends: ["Flat", "Bulging"],
    blurb: "Bows the picture outward, like curved tube glass." },
  { key: "vignette", label: "Vignette", ends: ["Off", "Dark"],
    blurb: "Dims the edges and corners, where real tubes lose " +
      "brightness." },
  { key: "flicker", label: "Flicker", ends: ["Steady", "Shimmer"],
    blurb: "A faint brightness shimmer as the beam sweeps the screen." },
  { key: "grain", label: "Noise", ends: ["Clean", "Grainy"],
    blurb: "Subtle analog grain over the whole image." },
];

// Monitor front-panel controls — adjustments a real tube offered,
// applied after all the tube traits.
const PIC_SPECS: SliderSpec[] = [
  { key: "brightness", label: "Brightness", ends: ["Dim", "Bright"],
    fmt: offset,
    blurb: "The master drive level — how hard the beam pushes the " +
      "phosphors. Pushed too far it washes out the scanlines." },
  { key: "contrast", label: "Contrast", ends: ["Low", "High"], fmt: offset,
    blurb: "Separates bright from dark around the picture's middle. " +
      "Higher contrast deepens the water and heats the highlights." },
  { key: "zoom", label: "Overscan", ends: ["None", "Tight"],
    blurb: "Real sets run the raster a little past the glass — this " +
      "zooms in, cropping the outermost pixels like the bezel did." },
  { key: "hsize", label: "Width", ends: ["Narrow", "Wide"], fmt: offset,
    blurb: "The width pot from the service menu — stretches or " +
      "squeezes the raster sideways inside the glass." },
  { key: "vsize", label: "Height", ends: ["Short", "Tall"], fmt: offset,
    blurb: "The height pot — tubes drifted tall or squat as they " +
      "warmed up, and owners dialed it back by hand." },
  { key: "hpos", label: "Horizontal position", ends: HPOS_ENDS,
    fmt: (v) => positionText(v, HPOS_ENDS),
    blurb: "The horizontal position pot. Slides the whole picture " +
      "left or right inside the glass, to center a raster that drifted." },
  { key: "vpos", label: "Vertical position", ends: VPOS_ENDS,
    fmt: (v) => positionText(v, VPOS_ENDS),
    blurb: "The vertical position pot. Raises or lowers the whole " +
      "picture inside the glass." },
  { key: "skew", label: "Horizontal skew",
    ends: ["Leans left", "Leans right"], fmt: offset,
    blurb: "The parallelogram pot — the raster's top edge slides " +
      "sideways, leaning the whole picture." },
  { key: "vskew", label: "Vertical skew",
    ends: ["Slopes down", "Slopes up"], fmt: offset,
    blurb: "The vertical parallelogram pot — the raster's right edge " +
      "slides up or down, sloping the whole picture." },
  { key: "perspective", label: "Perspective",
    ends: ["Faces left", "Faces right"], fmt: offset,
    blurb: "The keystone pot — swings the raster like the tube " +
      "turning on its stand, so one edge looms large while the " +
      "other shrinks back." },
  { key: "red", label: "Red gain", ends: ["Less", "More"], fmt: offset,
    blurb: "Trims the red gun, like a service-menu adjustment. " +
      "Lower it to cool the picture, raise it to warm." },
  { key: "green", label: "Green gain", ends: ["Less", "More"], fmt: offset,
    blurb: "Trims the green gun — the brightest of the three on a " +
      "tube, so small moves go far." },
  { key: "blue", label: "Blue gain", ends: ["Less", "More"], fmt: offset,
    blurb: "Trims the blue gun. Aging tubes drift blue-weak — a " +
      "nudge restores the water's depth." },
];
const ALL_SPECS: SliderSpec[] = [...SPECS, ...PIC_SPECS];
const specOf = (k: CrtLevel): SliderSpec =>
  ALL_SPECS.find((s) => s.key === k)!;

/** Group boxes and the slider rows inside them (three per row). */
interface Group { title: string; rows: CrtLevel[][] }

/** The phosphor mask types, in CRT_MASKS order, as the pop-up names
 * them. No machine picks one: which tube each case shipped with is
 * unverified, so the choice stays the user's. */
const MASK_TYPES: readonly { mask: CrtMask; name: string; blurb: string }[] = [
  { mask: "aperture", name: "Aperture grille",
    blurb: "Unbroken vertical red, green and blue phosphor stripes." },
  { mask: "slot", name: "Slot mask",
    blurb: "The stripes cut into short slots, staggered like " +
      "brickwork, the pattern of most TV tubes." },
  { mask: "shadow", name: "Shadow mask",
    blurb: "Red, green and blue dots in staggered triads, the pattern " +
      "of most computer monitors of the era." },
];
const maskTypeOf = (): (typeof MASK_TYPES)[number] =>
  MASK_TYPES.find((t) => t.mask === cfg.mask) ?? MASK_TYPES[0]!;

/** A tube choice the caption area can explain, dimmed like a slider
 * while the effect is off. */
interface ChoiceSpec { choice: "mask"; label: string; value(): string;
                       blurb(): string }
const MASK_CHOICE: ChoiceSpec = {
  choice: "mask", label: "Mask type",
  value: () => maskTypeOf().name, blurb: () => maskTypeOf().blurb,
};

const MONITOR_GROUPS: Group[] = [
  { title: "Beam & Phosphor",
    rows: [["scanlines", "softening", "misconvergence"],
           ["bloom", "overdrive", "grille"]] },
  { title: "Glass & Signal",
    rows: [["curvature", "vignette"], ["flicker", "grain"]] },
];
const PICTURE_GROUPS: Group[] = [
  { title: "Picture", rows: [["brightness", "contrast", "zoom"]] },
  { title: "Geometry", rows: [["hsize", "hpos", "skew"],
                             ["vsize", "vpos", "vskew"],
                             ["perspective"]] },
  { title: "Color", rows: [["red", "green", "blue"]] },
];

type PaneId = "machine" | "monitor" | "picture" | "effects" |
  "lighting" | "sound";
const PANES: { id: PaneId; label: string; icon: string; hint: string;
               /** Hint while the CRT effect is off (its sliders dim). */
               offHint?: string;
               keys: (keyof CrtConfig)[] }[] = [
  { id: "machine", label: "Machine", icon: "icon-machine",
    hint: "Choose a computer case, a glass aquarium, or a bare tank.", keys: [] },
  { id: "monitor", label: "Monitor", icon: "icon-monitor",
    hint: "How the picture tube draws the tank. Point at a slider " +
      "to see what it does.",
    offHint: "Turn on Simulate a CRT monitor to adjust the picture tube.",
    keys: [...SPECS.map((s) => s.key), "mask"] },
  { id: "picture", label: "Picture", icon: "icon-picture",
    hint: "The monitor's front-panel controls, applied after the " +
      "tube. Point at a slider to see what it does.",
    offHint: "These controls adjust the CRT effect. Turn on Simulate a " +
      "CRT monitor in the Monitor pane to use them.",
    keys: PIC_SPECS.map((s) => s.key) },
  { id: "effects", label: "Effects", icon: "icon-effects",
    hint: "The extra touches Finsical draws that the original game " +
      "did not — clear a box for the plainer look. Point at a box " +
      "to see what it does.", keys: [] },
  { id: "lighting", label: "Lighting", icon: "icon-lighting",
    hint: "How the tank is lit. Point at a pop-up menu to see what it " +
      "does.", keys: [] },
  { id: "sound", label: "Sound", icon: "icon-sound",
    hint: "How the tank sounds. Point at a control to see what it does.",
    keys: [] },
];
const PANE_KEY = "finsical:prefsPane";

interface CrtSnap { available?: boolean; on?: boolean; cfg?: unknown;
                     picture?: boolean }
let cfg: CrtConfig = { ...CRT_DEFAULTS };
let greeted = false;
// Sliders being dragged ignore state echoes so a push can't tug the
// knob out from under the pointer.
const dragging = new Set<CrtLevel>();
// After a manual toggle, stale in-flight echoes of the master switch
// are skipped until the echo reflecting it lands — but a rejection
// (tank reports the effect can't run) must still apply, and the latch
// times out so a dropped post can't wedge the checkbox.
let onTouched = false;
let onTouchTimer: ReturnType<typeof setTimeout> | undefined;
// The tank reports whether the CRT effect can run at all. While it
// can't, the switch and everything hanging off it stay dimmed and the
// pane caption explains why.
let crtAvail = true;
// Machine picks latch the same way: pushes already in flight still
// carry the previous case and would snap the list back mid-browse.
let machinePending: string | null = null;
let machineTimer: ReturnType<typeof setTimeout> | undefined;
// Mask type picks latch like machine picks.
let maskPending: CrtMask | null = null;
let maskTimer: ReturnType<typeof setTimeout> | undefined;
function latchMask(mask: CrtMask): void {
  maskPending = mask;
  clearTimeout(maskTimer);
  // One round-trip is plenty; after that the next push resyncs.
  maskTimer = setTimeout(() => { maskPending = null; }, 1500);
}
// Slider drags fire input per step — coalesce to one bus post per
// frame, carrying every trait touched since the last one.
let pendingCfg: Partial<CrtConfig> | null = null;
let postScheduled = false;
// Lighting picks latch like machine picks.
let lighting: Lighting = { ...LIGHTING_DEFAULTS };
let lightPending: Lighting | null = null;
let lightTimer: ReturnType<typeof setTimeout> | undefined;

function el(tag: string, cls = "", text = ""): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

const onBox = document.getElementById("crt-on") as HTMLInputElement;
// Declared beside onBox, not with the Sound pane's controls: it lives
// in the Monitor pane but carries a sound setting, and syncEnabled —
// which runs before the Sound section — dims it with the tube.
const flybackBox = document.getElementById("crt-flyback") as HTMLInputElement;
// The Monitor pane's "CRT effect in pictures" checkbox, under the
// switch and the whine: a capture preference, not a shader uniform,
// so it travels beside the CRT snap rather than inside CrtConfig.
// Latched like the master switch so a stale echo mid-toggle can't
// flip it back.
const crtPictureBox = document.getElementById("crt-picture") as HTMLInputElement;
let crtPictureTouched = false;
let crtPictureTimer: ReturnType<typeof setTimeout> | undefined;
const warnEl = document.getElementById("crt-warn")!;
const descEl = document.getElementById("pfdesc")!;
const defaultsBtn = document.getElementById("pfdefaults") as HTMLButtonElement;

const bus = openBus((m) => {
  if (m.op !== "state") return;
  const firstState = !greeted;
  greeted = true;
  const crt = (m.crt ?? {}) as CrtSnap;
  const availChanged = crtAvail !== (crt.available !== false);
  crtAvail = crt.available !== false;
  if (firstState || !onTouched || crt.available === false ||
      (crt.on === true) === onBox.checked) {
    onTouched = false;
    onBox.checked = crt.on === true;
    syncEnabled();
  }
  if (crt.picture !== undefined &&
      (firstState || !crtPictureTouched ||
       (crt.picture === true) === crtPictureBox.checked)) {
    crtPictureTouched = false;
    crtPictureBox.checked = crt.picture === true;
  }
  // Only warn when the tank explicitly reports the effect can't run —
  // a missing field just means an older page build.
  warnEl.hidden = crtAvail;
  setEnabled(onBox, crtAvail);
  // The warning sits in the flow where the preset row would draw over
  // it; hide the presets while they can't apply anyway.
  presetHost.hidden = !crtAvail;
  // Refresh the pane caption on a transition only — every push would
  // wipe a live slider's hover text on the other panes.
  if (availChanged) describe(null);
  if (crt.cfg !== undefined) {
    cfg = sanitizeCrtConfig(crt.cfg);
    if (maskPending === cfg.mask) maskPending = null;
    else if (maskPending !== null) cfg.mask = maskPending;
  }
  if (m.sound !== undefined) takeSound(sanitizeSoundConfig(m.sound));
  if (m.effects !== undefined) takeEffects(sanitizeEffects(m.effects));
  const mc = m.machine as { id?: unknown; caseId?: unknown } | undefined;
  const caseId = mc?.caseId ?? mc?.id;
  if (typeof caseId === "string" &&
      (machinePending === null || caseId === machinePending)) {
    machinePending = null;
    showMachine(caseId);
  }
  // A missing field means an older tank build: keep what's shown.
  if (m.lighting !== undefined) {
    const l = sanitizeLighting(m.lighting);
    if (lightPending === null || sameLighting(l, lightPending)) {
      lightPending = null;
      lighting = l;
      syncLighting();
    }
  }
  const ks = m.keepScreenOn as { available?: unknown; on?: unknown } |
    undefined;
  if (ks !== undefined) {
    keepAvailable = ks.available === true;
    keepOn = ks.on === true;
    syncKeepScreen();
  }
  syncControls();
});

registerSprites(ICON_SPRITES, ICON_PALETTE);
hostWindow(document.getElementById("pwin")!, { title: "Preferences" });

// ---- the caption area -------------------------------------------------
// Explains whatever the pointer (or keyboard focus) is on, the way
// Balloon Help would, and falls back to the pane's own hint.
let pane: PaneId = "machine";
/** A captioned control with a plain input — a Sound pane checkbox or
 * slider, or an Effects pane box. */
interface CheckItem {
  label: string;
  blurb: string;
  input: HTMLInputElement;
  /** Shown after the label, like a slider's value. */
  value?: () => string;
}
let described: SliderSpec | ChoiceSpec | LightSpec | CheckItem | null =
  null;
let describedPreset: CrtPreset | null = null;
function describe(spec: SliderSpec | ChoiceSpec | LightSpec | CheckItem | null,
                  preset: CrtPreset | null = null): void {
  described = spec;
  describedPreset = preset;
  descEl.textContent = "";
  if (preset) {
    descEl.append(el("span", "osm-label", preset.label), ` — ${preset.blurb}`);
    return;
  }
  if (pane === "machine") {
    const m = MACHINES.find((x) => x.id === machineSel);
    if (m) {
      descEl.append(el("span", "osm-label", m.name), ` — ${m.blurb}`);
      return;
    }
  }
  // `pane` is a closed PaneId union and PANES covers every pane, so
  // this lookup cannot miss; both hint paths below share it. Only the
  // Monitor and Picture panes mount "key" sliders, both define offHint,
  // and syncEnabled dims exactly those sliders while off — onBox is the
  // switch they depend on, not some other pane's.
  const p = PANES.find((x) => x.id === pane)!;
  if (!spec) {
    descEl.textContent = !crtAvail && p.offHint
      ? "This device can't show the CRT effect. Settings are kept."
      : !onBox.checked && p.offHint ? p.offHint : p.hint;
    return;
  }
  // A dimmed tube slider explains the switch instead of showing a
  // value that cannot apply (tubeCaption pins the wording).
  if ("key" in spec || "choice" in spec) {
    const c = tubeCaption({
      label: spec.label,
      valueText: "key" in spec ? (spec.fmt ?? pct)(cfg[spec.key])
        : spec.value(),
      blurb: "key" in spec ? spec.blurb : spec.blurb(),
      offHint: p.offHint,
      crtOn: onBox.checked && crtAvail,
    });
    if (c.label === "") descEl.textContent = c.tail;
    else descEl.append(el("span", "osm-label", c.label), c.tail);
    return;
  }
  const [label, blurb] = "input" in spec
    ? [spec.value ? `${spec.label}: ${spec.value()}` : spec.label,
       spec.blurb]
    : [`${spec.label}: ${spec.value()}`, spec.blurb()];
  descEl.append(el("span", "osm-label", label), ` — ${blurb}`);
}

// ---- pane buttons -------------------------------------------------------
const strip = document.getElementById("pfstrip")!;
const paneTabs = new Map<PaneId, HTMLButtonElement>();
function showPane(id: PaneId, focus = false): void {
  pane = id;
  for (const p of PANES) {
    const tab = paneTabs.get(p.id)!;
    const on = p.id === id;
    tab.classList.toggle("osm-selected", on);
    tab.setAttribute("aria-selected", String(on));
    tab.tabIndex = on ? 0 : -1;
    document.getElementById(`pane-${p.id}`)!.hidden = !on;
  }
  if (focus) paneTabs.get(id)!.focus();
  defaultsBtn.hidden = id === "machine";
  document.getElementById("pffoot")!
    .classList.toggle("pfdefaults", !defaultsBtn.hidden);
  syncEnabled();
  describe(null);
  try { localStorage.setItem(PANE_KEY, id); } catch { /* unavailable */ }
}
for (const p of PANES) {
  const item = el("div", "pfpanebtn");
  const tab = el("button", "osm-bevel") as HTMLButtonElement;
  tab.type = "button";
  tab.id = `tab-${p.id}`;
  tab.setAttribute("role", "tab");
  tab.setAttribute("aria-controls", `pane-${p.id}`);
  tab.style.setProperty("--osm-icon", `var(--osm-sprite-${p.icon})`);
  const cap = el("span", "osm-bevel-caption", p.label);
  cap.id = `tabcap-${p.id}`;
  tab.setAttribute("aria-labelledby", cap.id);
  item.append(tab, cap);
  strip.appendChild(item);
  centerText(cap, true);
  document.getElementById(`pane-${p.id}`)!
    .setAttribute("aria-labelledby", tab.id);
  // Pane buttons select on press, like radio buttons.
  trackPress(tab, () => showPane(p.id));
  paneTabs.set(p.id, tab);
}
// Arrow keys move between the pane buttons (a vertical tab list).
strip.addEventListener("keydown", (e) => {
  if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  e.preventDefault();
  const i = PANES.findIndex((p) => p.id === pane);
  const n = (i + (e.key === "ArrowDown" ? 1 : PANES.length - 1)) % PANES.length;
  showPane(PANES[n]!.id, true);
});

// ---- machine pane ---------------------------------------------------------
// The cases in a list box, the selected one's art in a preview well.
// Selection is optimistic — the tank echoes it back in the next state
// push.
let machineSel = "";
const preview = document.getElementById("pfpreview")!;
const machineList = mountList(document.getElementById("pfmachines")!, {
  rowHeight: 16,
  label: "Machine",
  onSelect(i) {
    const m = MACHINES[i];
    if (!m || m.id === machineSel) return;
    machineSel = m.id;
    paintPreview();
    if (pane === "machine") describe(null);
    machinePending = m.id;
    clearTimeout(machineTimer);
    // One round-trip is plenty; after that the next push resyncs.
    machineTimer = setTimeout(() => { machinePending = null; }, 1500);
    bus.post({ op: "machine", id: m.id });
  },
});
machineList.setRows(MACHINES.map((m) => {
  const row = el("div", "", m.name);
  row.dataset.name = m.name;
  return row;
}));
function paintPreview(): void {
  const m = MACHINES.find((x) => x.id === machineSel);
  preview.textContent = "";
  if (!m) return;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `0 0 ${m.vbW} ${m.vbH}`);
  svg.innerHTML = previewMarkup(m);
  preview.appendChild(svg);
}
function showMachine(id: string): void {
  const i = MACHINES.findIndex((m) => m.id === id);
  if (i < 0 || id === machineSel) return;
  machineSel = id;
  machineList.select(i, false);
  paintPreview();
  if (pane === "machine") describe(null);
}

// ---- picture presets ---------------------------------------------------
// One-click full configs beside the per-slider Defaults: Authentic is
// the tuned defaults, the others are named restore paths (see crt.ts).
const presetHost = document.getElementById("pfpresets")!;
const presetBtns: HTMLButtonElement[] = [];

function applyPreset(p: CrtPreset): void {
  if (!onBox.checked) return;
  const tube = presetTube(p);
  // Drop coalesced slider changes still awaiting their rAF post for
  // the keys the preset overwrites — they carry pre-preset values.
  for (const k of Object.keys(tube) as (keyof CrtConfig)[])
    if (pendingCfg) delete pendingCfg[k];
  cfg = { ...cfg, ...tube };
  bus.post({ op: "crtConfig", cfg: tube });
  syncControls();
}

for (const p of CRT_PRESETS) {
  const btn = el("button", "osm-button pfpreset", p.label) as HTMLButtonElement;
  btn.type = "button";
  pushButton(btn, () => applyPreset(p));
  btn.addEventListener("pointerenter", () => {
    if (pane === "monitor" && !described) describe(null, p);
  });
  btn.addEventListener("pointerleave", () => {
    if (describedPreset === p) describe(null);
  });
  btn.addEventListener("focus", () => {
    // Same precedence as pointerenter: a live slider caption wins so
    // Tab-through doesn't yank it and blur can't reset it to the hint.
    if (pane === "monitor" && !described) describe(null, p);
  });
  btn.addEventListener("blur", () => {
    if (describedPreset === p) describe(null);
  });
  presetHost.appendChild(btn);
  presetBtns.push(btn);
}

// ---- sliders ------------------------------------------------------------
const sliders = new Map<CrtLevel, HTMLInputElement>();

function queueConfigPost(key: keyof CrtConfig): void {
  pendingCfg = { ...pendingCfg, [key]: cfg[key] };
  if (postScheduled) return;
  postScheduled = true;
  requestAnimationFrame(() => {
    postScheduled = false;
    const p = pendingCfg;
    pendingCfg = null;
    if (p) bus.post({ op: "crtConfig", cfg: p });
  });
}

/** One Keyboard-style slider: caption above, tick marks under the
 * track, end captions below. */
function slider(spec: SliderSpec): HTMLElement {
  const unit = el("div", "pfslider");
  const id = `sl-${spec.key}`;
  const label = spec.titlePopup === "mask"
    ? maskPopupTitle(unit, spec)
    : el("label", "osm-caption pflabel", spec.label);
  if (!spec.titlePopup) label.setAttribute("for", id);
  const track = el("div", "osm-slider");
  const input = document.createElement("input");
  input.type = "range";
  input.id = id;
  input.min = "0"; input.max = "100"; input.step = "1";
  if (spec.titlePopup) input.setAttribute("aria-label", spec.label);
  track.appendChild(input);
  const ends = el("div", "osm-caption pfends");
  ends.setAttribute("aria-hidden", "true");
  ends.append(el("span", "", spec.ends[0]), el("span", "", spec.ends[1]));
  unit.append(label, track, ends);

  input.addEventListener("input", () => {
    const v = Number(input.value) / 100;
    cfg[spec.key] = v;
    input.setAttribute("aria-valuetext", (spec.fmt ?? pct)(v));
    if (described === spec) describe(spec);
    queueConfigPost(spec.key);
  });
  input.addEventListener("pointerdown", () => dragging.add(spec.key));
  // Arrow/Home/End tweaks latch like drags — otherwise an echo
  // landing mid-adjustment yanks the knob back. Both paths clear on
  // blur. Only value-changing keys latch — a stray keypress mustn't
  // block echo sync until blur.
  input.addEventListener("keydown", (e) => {
    // Modifier-held arrows (⌘← line-nav muscle memory) don't step
    // the value — don't let them latch the guard either.
    if (!e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey &&
        ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown",
         "Home", "End", "PageUp", "PageDown"].includes(e.key))
      dragging.add(spec.key);
  });
  input.addEventListener("focus", () => describe(spec));
  input.addEventListener("blur", () => {
    dragging.delete(spec.key);
    if (described === spec) describe(null);
  });
  unit.addEventListener("pointerenter", () => describe(spec));
  unit.addEventListener("pointerleave", () => {
    // A drag keeps its caption until the pointer is released.
    if (described === spec && !dragging.has(spec.key) &&
        document.activeElement !== input) describe(null);
  });
  sliders.set(spec.key, input);
  return unit;
}

/** The mask type pop-up, standing in for its strength slider's
 * caption: the pop-up names the pattern, the slider sets how strongly
 * it shows. Picks are optimistic; the tank echoes them back. */
let maskPop: ReturnType<typeof mountPopup> | null = null;
let maskBtn: HTMLButtonElement | null = null;
function maskPopupTitle(unit: HTMLElement, spec: SliderSpec): HTMLElement {
  const host = el("div", "pflabel pftitlepop");
  const btn = el("button", "osm-popup") as HTMLButtonElement;
  btn.type = "button";
  host.appendChild(btn);
  maskBtn = btn;
  maskPop = mountPopup(btn, {
    items: MASK_TYPES.map((t) => t.name),
    selected: CRT_MASKS.indexOf(cfg.mask),
    label: MASK_CHOICE.label,
    onChange(i) {
      const t = MASK_TYPES[i];
      if (!t || t.mask === cfg.mask) return;
      cfg.mask = t.mask;
      latchMask(t.mask);
      queueConfigPost("mask");
      describe(MASK_CHOICE);
    },
  });
  const open = () => btn.getAttribute("aria-expanded") === "true";
  btn.addEventListener("pointerenter", () => describe(MASK_CHOICE));
  btn.addEventListener("pointerleave", () => {
    // Back on the slider's own area; an open menu keeps its caption.
    if (described === MASK_CHOICE && !open() &&
        document.activeElement !== btn) describe(spec);
  });
  btn.addEventListener("focus", () => describe(MASK_CHOICE));
  btn.addEventListener("blur", () => {
    // Opening the menu moves focus into it; the caption stays for it.
    if (described === MASK_CHOICE && !open() && !unit.matches(":hover"))
      describe(null);
  });
  unit.addEventListener("pointerleave", () => {
    if (described === MASK_CHOICE && !open() &&
        document.activeElement !== btn) describe(null);
  });
  return host;
}

function addGroups(groups: Group[], host: HTMLElement): void {
  for (const g of groups) {
    const box = el("div", "osm-group pfgroup");
    box.appendChild(el("div", "osm-group-title", g.title));
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", g.title);
    for (const row of g.rows) {
      const r = el("div", "pfrow");
      for (const k of row) r.appendChild(slider(specOf(k)));
      box.appendChild(r);
    }
    host.appendChild(box);
  }
}
addGroups(MONITOR_GROUPS, document.getElementById("pftraits")!);
addGroups(PICTURE_GROUPS, document.getElementById("pfpicture")!);
// Pointer release can be routed off the input — clear drags at window
// level so a missed pointerup can't wedge a slider out of echo sync.
const endDrags = () => {
  dragging.clear();
  volDragging = false;
  resyncVolume();
  // Lighting pop-ups have no drag to end.
  if (!described || !("key" in described || "input" in described)) return;
  // WebKit doesn't focus a range input on click, so a release over the
  // slider keeps its caption while the slider is still pointed at.
  const input = "key" in described ? sliders.get(described.key)!
    : described.input;
  if (document.activeElement !== input &&
      !input.closest(".pfslider, .osm-checkbox")!.matches(":hover"))
    describe(null);
};
window.addEventListener("pointerup", endDrags);
window.addEventListener("pointercancel", endDrags);

function syncControls(): void {
  for (const spec of ALL_SPECS) {
    const input = sliders.get(spec.key);
    if (!input || dragging.has(spec.key)) continue;
    input.value = String(Math.round(cfg[spec.key] * 100));
    input.setAttribute("aria-valuetext", (spec.fmt ?? pct)(cfg[spec.key]));
  }
  // setSelected closes an open menu, so only touch it when it differs.
  const mi = CRT_MASKS.indexOf(cfg.mask);
  if (maskPop && maskPop.selected !== mi) maskPop.setSelected(mi);
  if (described) describe(described);
}
syncControls();

// ---- the CRT switch ---------------------------------------------------
// The sliders only act through the CRT effect: they dim while it's off,
// the way Mac OS 8 dims controls that depend on an off switch.
function syncEnabled(): void {
  // A stored "on" can echo back while the effect can't run (WebGL
  // gone): the box stays checked as a kept setting, but nothing that
  // acts through the tube may come live.
  const live = crtAvail && onBox.checked;
  for (const input of sliders.values()) setEnabled(input, live);
  // The whine is the tube's: nothing to sing while the CRT is off.
  setEnabled(flybackBox, live);
  // The picture capture through the tube needs the tube running.
  setEnabled(crtPictureBox, live);
  if (maskBtn) maskBtn.disabled = !live;
  for (const btn of presetBtns) btn.disabled = !live;
  // Defaults only resets CRT sliders — dim it where none are live
  // (it still resets Sound on that pane, CRT or not).
  defaultsBtn.disabled = !live &&
    PANES.find((p) => p.id === pane)!.keys.length > 0;
  document.getElementById("pfpanes")!
    .classList.toggle("pfcrtoff", !live);
  // A preset caption is only useful while the effect can take it —
  // fall back to the pane hint (which switches to offHint when off).
  if (describedPreset) describe(null);
  else if (!described) describe(null);
}
syncEnabled();
trackHighlight(document.getElementById("pfcrt")!);
onBox.addEventListener("change", () => {
  syncEnabled();
  onTouched = true;
  clearTimeout(onTouchTimer);
  // One round-trip is plenty — if no matching echo lands, let the next
  // state push resync rather than staying optimistic forever.
  onTouchTimer = setTimeout(() => { onTouched = false; }, 1500);
  bus.post({ op: "crtEnabled", on: onBox.checked });
});
crtPictureBox.addEventListener("change", () => {
  crtPictureTouched = true;
  clearTimeout(crtPictureTimer);
  crtPictureTimer = setTimeout(() => { crtPictureTouched = false; }, 1500);
  bus.post({ op: "crtPicture", on: crtPictureBox.checked });
});

// ---- lighting pane -------------------------------------------------------
// The mode in one pop-up, the timer's hours in two more that dim unless
// the timer runs. Picks are optimistic; the tank echoes them back.
interface LightSpec { label: string; value(): string; blurb(): string }
const MODES: { mode: LightMode; name: string; blurb: string }[] = [
  { mode: "demo", name: "Fast day and night",
    blurb: "A whole day and night pass every 13 minutes, with a warm " +
      "dawn and dusk in between." },
  { mode: "timer", name: "Light timer",
    blurb: "The lights follow the device's clock, fading on and off at " +
      "the hours you set. Nights stay light enough to watch, with a " +
      "moonbeam that follows the real moon." },
  { mode: "always", name: "Always on", blurb: "Daylight all the time." },
];
const HOURS = Array.from({ length: 24 }, (_, h) => hourLabel(h));
const modeOf = (): (typeof MODES)[number] =>
  MODES.find((x) => x.mode === lighting.mode)!;
const sameLighting = (a: Lighting, b: Lighting): boolean =>
  a.mode === b.mode && a.on === b.on && a.off === b.off &&
  a.lamp === b.lamp;

function setLighting(p: Partial<Lighting>): void {
  lighting = { ...lighting, ...p };
  lightPending = { ...lighting };
  clearTimeout(lightTimer);
  // One round-trip is plenty; after that the next push resyncs.
  lightTimer = setTimeout(() => { lightPending = null; }, 1500);
  syncLighting();
  bus.post({ op: "lighting", lighting });
}

/** Wire a pop-up and its title to a caption, like the sliders. */
function lightControl(id: string, spec: LightSpec,
                      items: string[], label: string,
                      onChange: (i: number) => void) {
  const btn = document.getElementById(`pl-${id}`) as HTMLButtonElement;
  const unit = document.getElementById(`plc-${id}`)!;
  const pop = mountPopup(btn, { items, selected: 0, label, onChange });
  const open = () => btn.getAttribute("aria-expanded") === "true";
  unit.addEventListener("pointerenter", () => describe(spec));
  unit.addEventListener("pointerleave", () => {
    // An open menu keeps its caption while the pointer is on it.
    if (described === spec && !open() && document.activeElement !== btn)
      describe(null);
  });
  btn.addEventListener("focus", () => describe(spec));
  btn.addEventListener("blur", () => {
    // Opening the menu moves focus into it; the caption stays for it.
    if (described === spec && !open() && !unit.matches(":hover"))
      describe(null);
  });
  return { btn, pop, title: unit.querySelector("label")! };
}
const modeCtl = lightControl("mode", {
  label: "Lighting", value: () => modeOf().name, blurb: () => modeOf().blurb,
}, MODES.map((x) => x.name), "Lighting",
  (i) => setLighting({ mode: MODES[i]!.mode }));
const onCtl = lightControl("on", {
  label: "Lights on at", value: () => hourLabel(lighting.on),
  blurb: () => "The timer switches the lights on at this hour, and they " +
    "brighten through a warm dawn over the next half hour.",
}, HOURS, "Lights on at", (h) => setLighting({ on: h }));
const offCtl = lightControl("off", {
  label: "Off at", value: () => hourLabel(lighting.off),
  blurb: () => "The timer switches the lights off at this hour, and they " +
    "dim through a sunset glow into a moonlit night.",
}, HOURS, "Lights off at", (h) => setLighting({ off: h }));

/** Mac OS 8 makes a pop-up as wide as its widest item. The hours' is
 * "10:00 PM" in a 12-hour locale and "22:00" in a 24-hour one, so it
 * is measured in the pop-ups' own font once the bitmap strikes are in,
 * as a min-width over the stylesheet's (which stays the floor). */
function fitHourPopups(): void {
  const probe = document.createElement("span");
  probe.className = "osm-popup-title"; // the pop-up's own font
  probe.style.cssText =
    "position: absolute; visibility: hidden; white-space: nowrap";
  document.body.append(probe);
  let text = 0;
  for (const h of HOURS) {
    probe.textContent = h;
    text = Math.max(text, probe.getBoundingClientRect().width);
  }
  probe.remove();
  for (const { btn } of [onCtl, offCtl]) {
    // Computed, not laid out: the Lighting pane may be hidden now.
    const cs = getComputedStyle(btn);
    const chrome = ["borderLeftWidth", "borderRightWidth", "paddingLeft",
                    "paddingRight"] as const;
    const w = text + chrome.reduce((n, k) => n + parseFloat(cs[k]), 0);
    btn.style.minWidth = `${Math.ceil(w)}px`;
  }
}
void installOsmium().catch(() => { /* fallback fonts: measure them */ })
  .finally(fitHourPopups);

// The lamp checkbox, captioned like the pop-ups.
const lampBox = document.getElementById("pl-lamp") as HTMLInputElement;
const lampUnit = document.getElementById("pflamp")!;
const lampSpec: LightSpec = {
  label: "Lamp", value: () => lighting.lamp ? "On" : "Off",
  blurb: () => "Switch the lamp off for night, whatever the Lighting " +
    "setting says, and on again to hand the tank back to it. The L key " +
    "and Tank > Toggle Lights do the same.",
};
trackHighlight(lampUnit);
lampUnit.addEventListener("pointerenter", () => describe(lampSpec));
lampUnit.addEventListener("pointerleave", () => {
  if (described === lampSpec && document.activeElement !== lampBox)
    describe(null);
});
lampBox.addEventListener("focus", () => describe(lampSpec));
lampBox.addEventListener("blur", () => {
  if (described === lampSpec && !lampUnit.matches(":hover")) describe(null);
});
lampBox.addEventListener("change",
  () => setLighting({ lamp: lampBox.checked }));

// Keep screen on (Android only): the tank applies the flag through its
// shell bridge; this page just posts the intent and resyncs from the
// tank's state push. The row stays hidden where no shell can act.
let keepAvailable = false;
let keepOn = false;
const keepRow = document.getElementById("pfkeep-row")!;
const keepBox = document.getElementById("pl-keep") as HTMLInputElement;
function syncKeepScreen(): void {
  keepRow.hidden = !keepAvailable;
  keepBox.checked = keepOn;
}
keepBox.addEventListener("change", () => {
  keepOn = keepBox.checked;
  syncKeepScreen();
  bus.post({ op: "keepScreenOn", on: keepOn });
});
syncKeepScreen();

function syncLighting(): void {
  // setSelected closes an open menu, so only touch pop-ups that differ.
  const pick = (c: typeof modeCtl, i: number) => {
    if (c.pop.selected !== i) c.pop.setSelected(i);
  };
  pick(modeCtl, MODES.indexOf(modeOf()));
  pick(onCtl, lighting.on);
  pick(offCtl, lighting.off);
  lampBox.checked = lighting.lamp;
  const timer = lighting.mode === "timer";
  for (const c of [onCtl, offCtl]) {
    c.btn.disabled = !timer;
    c.title.classList.toggle("osm-disabled", !timer);
  }
  if (described && !("key" in described)) describe(described);
}
syncLighting();

// ---- the Sound pane ---------------------------------------------------
// Volume with its Mute box, then the tank's own sounds. Changes post
// as partial op:"soundConfig" messages, coalesced to one per frame like
// the CRT sliders.
let sound: SoundConfig = { ...SOUND_DEFAULTS };
// Values set here that the state pushes have yet to echo: pushes
// already in flight still carry the old ones and would flip a checkbox
// back. Like the CRT switch, the latch times out so a dropped post
// can't wedge a control.
let soundTouched: Partial<SoundConfig> = {};
let soundTimer: ReturnType<typeof setTimeout> | undefined;
let volDragging = false;
let pendingSound: Partial<SoundConfig> | null = null;
let soundPostScheduled = false;

const volInput = document.getElementById("snd-volume") as HTMLInputElement;
const volUnit = document.getElementById("pfvol")!;
const muteBox = document.getElementById("snd-mute") as HTMLInputElement;
const bubblesBox = document.getElementById("snd-bubbles") as HTMLInputElement;
const ambientBox = document.getElementById("snd-ambient") as HTMLInputElement;
const musicBox = document.getElementById("snd-music") as HTMLInputElement;

function postSound(patch: Partial<SoundConfig>): void {
  sound = { ...sound, ...patch };
  soundTouched = { ...soundTouched, ...patch };
  clearTimeout(soundTimer);
  soundTimer = setTimeout(() => { soundTouched = {}; }, 1500);
  pendingSound = { ...pendingSound, ...patch };
  syncSound();
  if (soundPostScheduled) return;
  soundPostScheduled = true;
  requestAnimationFrame(() => {
    soundPostScheduled = false;
    const p = pendingSound;
    pendingSound = null;
    if (p) bus.post({ op: "soundConfig", cfg: p });
  });
}

/** Adopt a state push's settings, except values still awaiting their
 * echo and the volume while it's being dragged. */
function takeSound(s: SoundConfig): void {
  for (const k of Object.keys(s) as (keyof SoundConfig)[]) {
    if (k in soundTouched) {
      if (soundTouched[k] !== s[k]) continue;
      delete soundTouched[k];
    }
    if (k === "volume" && volDragging) continue;
    sound = { ...sound, [k]: s[k] };
  }
  syncSound();
}

function syncSound(): void {
  if (!volDragging) volInput.value = String(Math.round(sound.volume * 100));
  volInput.setAttribute("aria-valuetext",
                        sound.muted ? "Muted" : pct(sound.volume));
  muteBox.checked = sound.muted;
  bubblesBox.checked = sound.bubbles;
  ambientBox.checked = sound.ambient;
  musicBox.checked = sound.music;
  flybackBox.checked = sound.flyback;
  // Mute keeps the volume, so the slider dims instead of dropping to
  // Off, the way Mac OS 8 dims controls that depend on an off switch.
  setEnabled(volInput, !sound.muted);
  volUnit.classList.toggle("pfoff", sound.muted);
  if (described) describe(described);
}

/** Re-sync the volume thumb from the tank when its drag latch clears.
 * While the latch holds, state echoes skip the volume, so a post that
 * never landed — the window was hidden before its animation frame
 * ran — would leave the thumb showing a value the tank never took
 * until some later push happened to arrive. Dropping the volume's echo
 * latch and asking for fresh state lets the tank's answer correct the
 * thumb in one round-trip. Trade-off: an older push still in flight
 * can flicker the thumb back until this change's own post lands and
 * echoes; a thumb stuck wrong is the worse failure. */
function resyncVolume(): void {
  if (pendingSound?.volume === undefined &&
      soundTouched.volume === undefined) return;
  delete soundTouched.volume;
  bus.post({ op: "hello" });
}

/** Point the caption area at a control while it's hovered or focused. */
function captioned(item: CheckItem, host: HTMLElement): void {
  item.input.addEventListener("focus", () => describe(item));
  item.input.addEventListener("blur", () => {
    if (item.input === volInput) {
      volDragging = false;
      resyncVolume();
    }
    if (described === item) describe(null);
  });
  host.addEventListener("pointerenter", () => describe(item));
  host.addEventListener("pointerleave", () => {
    // A volume drag keeps its caption until the pointer is released.
    if (described === item && !(item.input === volInput && volDragging) &&
        document.activeElement !== item.input) describe(null);
  });
}

captioned({ label: "Volume", input: volInput,
            value: () => sound.muted ? "Muted" : pct(sound.volume),
            blurb: "How loud the tank plays everything: bubbles, glass " +
              "taps, feeding and the water. All the way left is silent." },
          volUnit);
captioned({ label: "Mute", input: muteBox,
            blurb: "Silences every sound the tank makes. The volume " +
              "stays where it is for when you turn sound back on." },
          document.getElementById("pfmute")!);
captioned({ label: "Bubble sounds", input: bubblesBox,
            blurb: "A soft bloop now and then as a bubble rises, and " +
              "a plip when you pop one. Sounds you add with \"bubble\" " +
              "or \"pop\" in their names replace the built-in ones." },
          document.getElementById("pfbubbles")!);
captioned({ label: "Water ambience", input: ambientBox,
            blurb: "The filter's steady bubbling, looped under " +
              "everything else as in the original game." },
          document.getElementById("pfambient")!);
captioned({ label: "Fish music", input: musicBox,
            blurb: "Each fish plays a soft note when it turns, higher " +
              "near the surface, an octave down at night. Off by " +
              "default: the tank's own sounds come from the original." },
          document.getElementById("pfmusic")!);
captioned({ label: "Flyback whine", input: flybackBox,
            blurb: "The CRT's transformer singing at 15.7 kHz, as real " +
              "tubes did — faint, and younger ears hear it better. It " +
              "plays only while the monitor simulation runs, and Mute " +
              "and the volume slider reach it like every sound." },
          document.getElementById("pfflyback")!);

volInput.addEventListener("input", () =>
  postSound({ volume: Number(volInput.value) / 100 }));
volInput.addEventListener("pointerdown", () => { volDragging = true; });
// Value-changing keys latch like a drag, as on the CRT sliders.
volInput.addEventListener("keydown", (e) => {
  if (!e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey &&
      ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown",
       "Home", "End", "PageUp", "PageDown"].includes(e.key))
    volDragging = true;
});
muteBox.addEventListener("change", () =>
  postSound({ muted: muteBox.checked }));
bubblesBox.addEventListener("change", () =>
  postSound({ bubbles: bubblesBox.checked }));
ambientBox.addEventListener("change", () =>
  postSound({ ambient: ambientBox.checked }));
musicBox.addEventListener("change", () =>
  postSound({ music: musicBox.checked }));
flybackBox.addEventListener("change", () =>
  postSound({ flyback: flybackBox.checked }));
for (const id of ["pfmute", "pfbubbles", "pfambient", "pfmusic", "pfflyback"])
  trackHighlight(document.getElementById(id)!);
// The Monitor pane's capture checkbox, captioned here because the
// captioned() helper reads Sound-pane state (volInput, volDragging)
// that is only defined by this point in the module.
captioned({ label: "CRT effect in pictures", input: crtPictureBox,
            value: () => crtPictureBox.checked ? "On" : "Off",
            blurb: "Take a Picture saves the tank as seen through the " +
              "tube — scanlines, curvature and all — instead of the " +
              "clean 2D pixels. Needs Simulate a CRT monitor on; the " +
              "clean capture stays the default." },
          document.getElementById("pfcrtpicture")!);
trackHighlight(document.getElementById("pfcrtpicture")!);
syncSound();

// ---- the Effects pane ---------------------------------------------------
// A box per extra the tank draws over the original game's picture.
// Changes post as partial op:"effectsConfig" messages; like the CRT
// switch, a toggle still awaiting its echo latches so a state push in
// flight can't flip the box back.
let effects: EffectsConfig = { ...EFFECTS_DEFAULTS };
let fxTouched: Partial<EffectsConfig> = {};
let fxTimer: ReturnType<typeof setTimeout> | undefined;

const FX_SPECS: { key: keyof EffectsConfig; label: string;
                  blurb: string }[] = [
  { key: "sunlight", label: "Sun shafts and caustics",
    blurb: "Daylight slants through the water and a shimmering web " +
      "of caustics plays over the lower tank and the gravel. Off " +
      "lights the water evenly, the way the original did." },
  { key: "surface", label: "Waves on the surface",
    blurb: "The waterline is a row of springs: splashes, knocks and " +
      "fish cruising along the top send waves down it, and the view " +
      "just under it wavers. Off draws the flat line the original " +
      "had." },
  { key: "splashes", label: "Ripples and splashes",
    blurb: "A knock on the glass rings where it lands, and food or a " +
      "new fish kicks up droplets going in." },
  { key: "sway", label: "Swaying plants",
    blurb: "Plants and decor drift in the current, the tips further " +
      "than the roots. Off draws each piece still." },
  { key: "murk", label: "Murky water",
    blurb: "Fouled water shows a green-brown wash with debris " +
      "drifting in it. Off keeps the water clear however dirty it " +
      "gets — Tank Stats still reports the readings." },
  { key: "torch", label: "Pointer torch",
    blurb: "Hovering over a dark tank lights a warm circle around " +
      "the pointer, like a torch held to the glass." },
  { key: "thermometer", label: "Thermometer strip",
    blurb: "A liquid-crystal thermometer stuck on the front glass: the " +
      "cell at the water's temperature turns green. Point at it for " +
      "the reading." },
  { key: "snail", label: "Snail visits",
    blurb: "Every so often a snail creeps in and crosses the gravel." },
  { key: "cat", label: "Cat visits",
    blurb: "Now and then a cat reaches down over the rim and bats at " +
      "the glass, and the fish scatter. Off keeps the cat away." },
  { key: "smudges", label: "Prints on the glass",
    blurb: "Wherever a fish settles, it leaves a faint print on the " +
      "inside of the glass, and the marks a corner collects build " +
      "into a greasy bloom. The glass remembers while the tank is " +
      "open — never between visits — and off by default." },
];
const fxBoxes = new Map<keyof EffectsConfig, HTMLInputElement>();

function postEffect(patch: Partial<EffectsConfig>): void {
  effects = { ...effects, ...patch };
  fxTouched = { ...fxTouched, ...patch };
  clearTimeout(fxTimer);
  // One round-trip is plenty; after that the next push resyncs.
  fxTimer = setTimeout(() => { fxTouched = {}; }, 1500);
  syncEffects();
  bus.post({ op: "effectsConfig", cfg: patch });
}

/** Adopt a state push's flags, except ones still awaiting their echo. */
function takeEffects(s: EffectsConfig): void {
  for (const k of Object.keys(s) as (keyof EffectsConfig)[]) {
    if (k in fxTouched) {
      if (fxTouched[k] !== s[k]) continue;
      delete fxTouched[k];
    }
    effects = { ...effects, [k]: s[k] };
  }
  syncEffects();
}

function syncEffects(): void {
  for (const [k, input] of fxBoxes) input.checked = effects[k];
  if (described) describe(described);
}

for (const spec of FX_SPECS) {
  const unit = el("label", "osm-checkbox");
  const input = document.createElement("input");
  input.type = "checkbox";
  unit.append(input, spec.label);
  document.getElementById("pfxlist")!.appendChild(unit);
  fxBoxes.set(spec.key, input);
  input.addEventListener("change", () =>
    postEffect({ [spec.key]: input.checked } as Partial<EffectsConfig>));
  trackHighlight(unit);
  captioned({ label: spec.label, input,
              value: () => effects[spec.key] ? "On" : "Off",
              blurb: spec.blurb }, unit);
}
syncEffects();

// Defaults restores the visible pane's settings only. The other panes
// are out of sight and stay as they are.
pushButton(defaultsBtn, () => {
  if (pane === "lighting") {
    setLighting({ ...LIGHTING_DEFAULTS });
    return;
  }
  if (pane === "sound") {
    postSound({ ...SOUND_DEFAULTS });
    return;
  }
  if (pane === "effects") {
    postEffect({ ...EFFECTS_DEFAULTS });
    return;
  }
  const keys = PANES.find((p) => p.id === pane)!.keys;
  if (!keys.length) return;
  // Drop coalesced slider changes still awaiting their rAF post for
  // these keys — they carry pre-reset values.
  const reset: Partial<CrtConfig> =
    Object.fromEntries(keys.map((k) => [k, CRT_DEFAULTS[k]]));
  cfg = { ...cfg, ...reset };
  for (const k of keys) if (pendingCfg) delete pendingCfg[k];
  // A pick still awaiting its echo must not win over the reset.
  if (reset.mask !== undefined) latchMask(reset.mask);
  bus.post({ op: "crtConfig", cfg: reset });
  syncControls();
});

let initial: PaneId = "machine";
try {
  const saved = localStorage.getItem(PANE_KEY);
  if (PANES.some((p) => p.id === saved)) initial = saved as PaneId;
} catch { /* storage unavailable */ }
showPane(initial);
// The machine list takes the arrow keys as soon as the window opens.
if (initial === "machine") machineList.element.focus({ preventScroll: true });

// Seed the pane from the tank's own choice. Without a tank — or before
// the first state push — showMachine() never runs and the list shows no
// selection with a blank preview well. The first push overwrites this;
// select(..., false) keeps the seed from posting a machine change.
// savedMachineId owns the storage try/catch, so a render failure can't
// be mistaken for blocked storage.
showMachine(savedMachineId());

// The tank page may still be loading when the window opens — retry the
// hello until a state push arrives.
let tries = 0;
const greet = setInterval(() => {
  if (greeted || ++tries > 60) clearInterval(greet); // give up after 30s
  else bus.post({ op: "hello" });
}, 500);
bus.post({ op: "hello" });
// Slow heartbeat after first contact: re-syncs if the tank page
// reloads mid-session. Skipped while hidden — a closed window's
// hellos would just be relayed and filtered anyway.
setInterval(() => {
  if (greeted && !document.hidden) bus.post({ op: "hello" });
}, 10_000);
// Snap to fresh state the moment the window is shown again — the
// relay skips pushes to hidden windows, so a reopened one is stale.
// No `greeted` guard: if the greet loop gave up (tank still loading),
// refocusing retries contact — the relay drops it harmlessly if the
// tank isn't there yet.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) bus.post({ op: "hello" });
});
// Right-click inside a borderless WebKit window surfaces WebKit's
// generic menu (Reload etc.) — nothing in it applies to a desk
// accessory, so swallow it like the tank page does. Editable fields
// keep their native Cut/Copy/Paste menu (web/contextmenu.ts).
window.addEventListener("contextmenu", swallowContextMenu);
