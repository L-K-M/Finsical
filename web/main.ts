import { BOTTOM_PAD, DAY_TICKS, FOOD_ENTRY_Y, GESTATION_MINUTES, Sim,
         SURFACE, WAKE_LIGHT } from "../core/sim.js";
import { lightAt, nightFloor, sanitizeLighting } from "../core/light.js";
import { fishPose, pitch, restPose } from "../core/pose.js";
import { FISH_CAP, HUNGER_SEEK, QUALITY_SEEK, TANK_SIZE }
  from "../core/tuning.js";
import { planFrame } from "../core/loop.js";
import { parseTank } from "./savedtank.js";
import type { SavedTank, SceneryChoice } from "./savedtank.js";
import { waterReadings, worstOutsideIdeal } from "../core/aquarium/life.js";
import { DEFAULT_CARE, sanitizeCare, tightestLimits }
  from "../core/data/species.js";
import type { SpeciesCare } from "../core/data/species.js";
import { conditionLabel, causeName, diseaseName, eventText, isWeak,
         moodLine, noticeText, WEAK_HEALTH } from "./lifecopy.js";
import { sitDue, sitFitsScreen, sitReportLines } from "./sitreport.js";
import type { SitEvent } from "./sitreport.js";
import { MEDICINES } from "../core/aquarium/disease.js";
import { decodeIndexedPng, loadAzpack, SpriteSheet } from "../core/data/azpack.js";
import { isPack } from "../core/data/fsh.js";
import { isBmp } from "../core/data/bmp.js";
import { hasMacPictures } from "../core/data/macpics.js";
import { isPict } from "../core/data/pict.js";
import { azpackDropMessage, BACKDROP_MIN, isPhoto, isRefusedPicture,
         PHOTO_MAX_BYTES, PHOTO_MAX_PIXELS, prepareDrop }
  from "./drop.js";
import { decodePackOffThread, PackDecodeCancelled } from "./packworker.js";
import type { PackDecodeJob } from "./packworker.js";
import { createDropQueue, reportsUnusableFiles } from "./dropqueue.js";
import { EMPTY_HINT_TEXT, emptyHintVisible, isRealFish } from "./emptyhint.js";
import { makeRng } from "../core/rng.js";
import { photoDimensions, photoToIndexed } from "./photo.js";
import { decorFrame, decorPhase, decorPhaseFrac, keyToZero }
  from "../core/data/decor.js";
import { decorDepth, drawOrder } from "../core/depth.js";
import type { Cover } from "../core/depth.js";
import { bodySize, paintedHalfExtents, pickDrawableSheet }
  from "../core/data/swimsheet.js";
import { fishScale } from "./artscale.js";
import { loadSoundConfig, panFor, sanitizeSoundConfig, TankAudio,
         NOTE_GAIN, NOTE_GRACE_GAIN } from "./audio.js";
import { NoteGate, noteFor } from "./fishmusic.js";
import { drawRipples, drawSplashes, newSplash, tickRipples,
         tickSplashes } from "./fx.js";
import type { Ripple, Splash } from "./fx.js";
import { sanitizeEffects } from "./effects.js";
import { pushButton } from "osmium-ui";
import { alertBoxIn, alertOpen, alertWidth, setAlertBounds, setAlertSound,
         showAlert } from "./alert.js";
import { swallowContextMenu } from "./contextmenu.js";
import { LONG_PRESS_MS, MOVE_TOLERANCE_PX, touchDecision, touchStart }
  from "./touchgesture.js";
import type { TouchGesture } from "./touchgesture.js";
import { recentTaps, shouldScold } from "./scold.js";
import { DROP_SOUNDS_MAX, importTankDecision } from "./dropcap.js";
import { backfillStarterSounds, launchOffer, showWelcome, welcomeGate }
  from "./welcome.js";
import type { StarterOffer } from "./welcome.js";
import { clampDecorCopies, decorCopyRoom, decorRefusal, fetchAddon,
         importAddon, installCancelReason, installProblem,
         mountImportPanel, orphanedSounds, recordAddon,
         qualifySoundItemName, isListed, sceneryFix,
         usablePacks,
         usableProblem, COLLECTIONS, isArchiveUrl }
  from "./import.js";
import { SWAY_AMP, SWAY_BANDS, swayOffset } from "./sway.js";
import { fitThenReplace } from "./sceneryfit.js";
import { fileSoundRecords, qualifySoundNames } from "../core/data/snd.js";
import { isLocalPack, LOCAL_PREFIX, localPacks, packDelete, packPut, packGet, packHas,
         sndsGet, sndsMerge, sndsRemove } from "./store.js";
import { azpackName, azpackStorageKey, zipFiles, unzipFiles, readUnzipped }
  from "./azpackstore.js";
import { coverCrop, decorCanvases, gravelKey, gravelStripHeight, imageCanvas,
         isBackdropImage, isGravelImage,
         previewOf, sizedDecorCanvases, soundIcon, swimCanvas }
  from "./render.js";
import { placeholderFrames } from "./placeholder.js";
import { corpseSprite } from "./corpse.js";
import { needsCleanPicture } from "./picture.js";
import { capRefusal, entryKey, entryOfSlot, entryStem, legacyEntries,
         partName, restoredFish, savedFish } from "./tankmodel.js";
import { nextNotice, noticePoint } from "./curiosity.js";
import type { Notice } from "./curiosity.js";
import { laserAim } from "./laser.js";
import type { LaserAim } from "./laser.js";
import { containPoint, isFeedZone, tankMap } from "./feedzone.js";
import { mountNameTags } from "./nametags.js";
import { cleanFishName, fishLabel, NAME_MAX } from "./fishname.js";
import { PAW_ART, PAW_FIRST, PAW_FIRST_RANGE, PAW_FUR, PAW_GAP,
         PAW_GAP_RANGE, PAW_W, pawPose, pawSpawnX, pawSwatAt }
  from "./catpaw.js";
import type { PawVisit } from "./catpaw.js";
import { SNAIL_H, snailCanvas, snailPose, snailSpawn } from "./snail.js";
import { plantAreaOf } from "./plants.js";
import { clampCenter, decorLeft, pickDecor, savedPlace, spreadCenter,
         widestGapCenter } from "./arrange.js";
import { placeItem, tankFit } from "./tanklayout.js";
import type { TankLayout } from "../core/data/azn.js";
import type { Footprint } from "./arrange.js";
import { spotlightAlive } from "./spotlight.js";
import { nextInfoFish } from "./infocycle.js";
import { mountAnnouncer } from "./announce.js";
import { THERMO_H, THERMO_W, thermoCanvas, thermoTip, sharedTempBand }
  from "./thermometer.js";
import { idealBand, thermoReading, THERMO_MOVE_PX, THERMO_PRESS_MS }
  from "./thermoread.js";
import { decodeImage } from "./decode.js";
import { bootActive, bootPhase, drawBoot, fadeProgress, paradeIcon }
  from "./boot.js";
import { watchDevicePixelRatio } from "./resolution.js";
import { CardBox } from "./cardbox.js";
import { acceptsTankIntent, fishThumbKey, inNativeShell, openBus }
  from "./bus.js";
import { applyKeepScreenOn, applyKeepScreenOnToShell, inAndroidShell,
         readKeepScreenOn }
  from "./keepscreen.js";
import { claimTank, LEASE_TTL_MS } from "./tankclaim.js";
import { watchElementSize } from "./relayout.js";
import { autosaveDue, autosaveLabel, autosaveSummary, autosavesInTimeOrder,
         clearUnreadable, installSave, isNewerSave, localStore, pushAutosave,
         readAutosaves, readRaw, SAVE_KEY, stashUnreadable,
         UNREADABLE_KEY, writeSave, writeSaveGivingUpRing }
  from "./tanksave.js";
import { docOpen, menuOpen, mountTankMenuBar, openClientWindow }
  from "./menubar.js";
import { stateLabel } from "./overviewmodel.js";
import { DIARY_LIMIT, sanitizeDiary } from "./diary.js";
import { crtClientToTank, crtTankToClient, initCrt, pictureSource,
         sanitizeCrtConfig }
  from "./crt.js";
import { bubbleOffset, bubblePops, drawAir, drawBubblePop, drawCausticSurface,
         drawBubbles, drawFood, drawLaser, drawLight, drawMurk, drawNight,
         drawRefraction, drawSurface, drawTorch, feederPinch, feedPinch,
         feedRoom, keepTorch,
         paintSmudges, smudgePrint, sunFactor, tapBubble, torchShows }
  from "./water.js";
import { disturbSurface, newSurface, surfaceLine, SURFACE_W, tickSurface }
  from "./surface.js";
import {
  backgroundMarkup, glassRect, machineById, MACHINE_KEY, rasterInGlass, rasterZoom,
  savedMachineId, SCREENBACK_HOLE_PAD, shellMarkup,
} from "./machines.js";
import { zenFillScale } from "./zenfill.js";
import type { CrtConfig } from "./crt.js";
import type { EffectsConfig } from "./effects.js";
import type { SurfaceBounds, SurfacePaint, WaterMotion } from "./water.js";
import type { SoundConfig } from "./audio.js";
import type { Machine } from "./machines.js";
import type { Lighting } from "../core/light.js";
import type { BusMsg } from "./bus.js";
import type { Importable } from "./import.js";
import type { Fish, FishState } from "../core/sim.js";
import type { SnailVisit } from "./snail.js";
import type { AzpackManifest, IndexedImage } from "../core/data/azpack.js";

const TANK = TANK_SIZE;
const TICKS_PER_SECOND = 30;
const STEP_MS = 1000 / TICKS_PER_SECOND;

const canvas = document.getElementById("tank") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;
ctx.imageSmoothingEnabled = false;

// What a key or menu command did, for a screen reader: the canvas
// paints the answer (pellets, the pause banner, the lamp), but a
// non-visual user cannot see it. A polite, visually-hidden live
// region speaks the outcome instead. Mounted here, before the launch
// restore below calls setCrt, and kept mounted so a message that
// arrives while it is empty is still announced.
const sayEl = document.createElement("div");
sayEl.id = "say"; // addressable for tests and aria-labelledby
sayEl.setAttribute("role", "status");
sayEl.setAttribute("aria-live", "polite");
sayEl.setAttribute("aria-atomic", "true");
sayEl.style.cssText = "position:absolute;width:1px;height:1px;" +
  "overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);" +
  "white-space:nowrap";
document.body.appendChild(sayEl);
const say = mountAnnouncer(sayEl);
// False while the module still evaluates: the launch restore calls
// setCrt, and a restored setting is not a command to announce.
let announceReady = false;

// Alerts sit on the machine's desktop — the screen rect inside the
// case — the way a Mac's alerts sat on its screen, instead of
// overhanging the monitor the tank lives in (a 340 px standard alert
// over a 320 px Plus-case tank at browser sizes). A window shrunk far
// enough has no room for that: alertBoxIn hands the alert the whole
// viewport (over the case) once the screen cannot hold a readable
// dialog, and before the first layout too, when the screen's zero rect
// would squeeze the alert to nothing.
const alertScreenEl = document.getElementById("screen");
if (alertScreenEl)
  setAlertBounds(() => {
    const r = alertScreenEl.getBoundingClientRect();
    // alertBoxIn drops screens too narrow for a readable dialog; the
    // height floor catches screens too short for the button row — the
    // .alertbody scroll wrapper handles tall text, but below this the
    // buttons themselves would not fit. The zero rect of the not-yet-
    // laid-out screen falls here too and gets the viewport.
    if (r.height < 120) return null;
    return alertBoxIn(r);
  });

// The loop only draws after a sim tick; requestPaint() asks for one draw
// without a tick, for changes the sim doesn't make (feeding, taps,
// installs, removals, settings) so they show at once even while no
// tick runs. Declared first: module-level setup (setCrt, lighting)
// already requests paints while the module evaluates.
let frameDirty = true;
function requestPaint(): void { frameDirty = true; }

/** Sim id the Overview's selection spotlights; null = none. */
let focusId: number | null = null;
// The Overview re-asserts its selection on a heartbeat — the focus is
// a lease, not a toggle. BroadcastChannel has no disconnect event and
// a bfcache eviction fires no pagehide, so without an expiry a
// vanished overview would leave its spotlight on the fish forever.
// Wall-clock, not ticks: a paused sim never advances tickCount, which
// would freeze the lease mid-flight.
let focusAt = -Infinity;
let focusOwner = "";
/** Lift a spotlight whose wall-clock lease lapsed or whose fish left
 * the tank; true when it lifted. One definition shared by render() (a
 * paint in itself) and frame() (which must request one). */
function liftStaleSpotlight(): boolean {
  if (focusId === null ||
      spotlightAlive(focusId, focusAt, Date.now(),
                     sim.fish.some((f) => f.id === focusId)))
    return false;
  // Clearing the owner too lets any live Overview's next beat reclaim
  // the spotlight after the holder dies silently.
  focusId = null;
  focusOwner = "";
  return true;
}

// ---- persistence ---------------------------------------------------------
// Tank state (fish, water, installed add-ons) survives restarts via
// localStorage. Add-ons are re-imported on launch — archives are
// immutable per URL so the same packs come back, in install order, so
// each fish's saved sheetIdx still points at the right sprite sheet.
/** A sentence an import leaves for the tank it launches, said once. */
const IMPORT_NOTE_KEY = "finsical:importNote";
const IMPORT_NOTE_TEXT = "Photos aren't part of a tank file, so the " +
  "imported tank has no photo backdrop.";

// The storage mechanics (keys, whether a write landed) live in
// web/tanksave.ts; SAVE_KEY is imported from there.
/** Parse a raw save only when this build can read all of it: a valid
 * tank whose add-ons all passed the shape check. */
function wholeTank(raw: string | null): SavedTank | null {
  if (raw === null) return null;
  try {
    const obj = JSON.parse(raw) as { addons?: unknown[] } | null;
    const t = parseTank(obj);
    return t && t.addons.length === obj?.addons?.length ? t : null;
  } catch { return null; }
}
/** True for the whole session when SAVE_KEY holds a save from a newer
 * Finsical (a numeric v above SAVE_VERSION): this build shows a new
 * tank instead and lets nothing write over that save — not pagehide,
 * not Revert, not Import. */
// Set by a tank import before it reloads: the pagehide /
// visibilitychange handlers would otherwise save the OLD tank over
// the freshly imported SAVE_KEY during unload.
let suppressSave = false;
let saveIsNewer = false;
/** True when SAVE_KEY reloads clean but the sidecar still holds a save
 * from a newer Finsical — an older build replaced the live save
 * after the newer one was kept aside. The copy stays until a build
 * that can read it saves over SAVE_KEY. */
let newerKeptAside = false;
/** Raw sidecar of a newer tank this build can read and that is newer
 * than the clean save in SAVE_KEY: offered once at launch to the owner
 * until they choose Use Newer Tank or Keep This Tank. */
let sidecarOffer: string | null = null;
/** The words for that situation, at launch and again at Import. */
const NEWER_SAVE_TEXT =
  "This tank was saved by a newer Finsical. This version can't read " +
  "it, shows a new tank and will not save over it. Update Finsical.";
function alertNewerSave(): void {
  showAlert({
    icon: "caution",
    text: NEWER_SAVE_TEXT,
    buttons: [{ title: "OK", default: true, cancel: true }],
  });
}
/** The words when an older Finsical replaced the live save and the
 * newer tank is still kept aside. */
const REPLACED_NEWER_SAVE_TEXT =
  "An older Finsical replaced this tank. The tank a newer Finsical " +
  "saved is kept aside. Update Finsical to get it back.";
function alertReplacedNewerSave(): void {
  showAlert({
    icon: "caution",
    text: REPLACED_NEWER_SAVE_TEXT,
    buttons: [{ title: "OK", default: true, cancel: true }],
  });
}
/** Install the readable newer sidecar as the live save: the present
 * tank goes to the backup (installSave), the sidecar becomes SAVE_KEY,
 * and only after that write succeeds is the sidecar cleared. */
function useNewerTank(raw: string): void {
  if (!claim.owned || sidecarOffer !== raw || suppressSave) return;
  if (installSave(saveStore, raw) === "failed") {
    showAlert({
      icon: "caution",
      text: "The newer tank couldn't be saved — storage is full or " +
            "blocked. Both tanks are still here.",
      buttons: [{ title: "OK", default: true, cancel: true }],
    });
    return;
  }
  clearUnreadable(saveStore);
  sidecarOffer = null;
  // Reload fires pagehide/visibilitychange, whose saveTank calls
  // would overwrite the installed newer tank with the older one.
  suppressSave = true;
  location.reload();
}
/** One alert at launch, owning window only, with a choice: Use Newer
 * Tank replaces the current save (keeping it in the backup); Keep This
 * Tank deletes the sidecar only when pressed. Closing the page without
 * an answer keeps the sidecar and offers again next launch. */
function offerNewerTank(raw: string): void {
  showAlert({
    icon: "caution",
    text: "An older Finsical replaced this tank. The tank a newer " +
          "Finsical saved is still here.",
    buttons: [
      { title: "Use Newer Tank", action: (alert) => {
        alert.close();
        useNewerTank(raw);
      } },
      { title: "Keep This Tank",
        action: (alert) => {
          alert.close();
          if (!claim.owned || sidecarOffer !== raw || suppressSave) return;
          sidecarOffer = null;
          clearUnreadable(saveStore);
        } },
    ],
  });
}
const claim = claimTank(() => {
  suppressSave = true;
  location.reload();
}, undefined, undefined, inNativeShell() || inAndroidShell() ? "shell" : "browser");
const saveStore = localStore();
function loadTank(): SavedTank | null {
  const raw = readRaw(saveStore, SAVE_KEY);
  if (raw === null) return null;
  // A newer Finsical wrote this save. Show a new tank and keep the
  // original aside — and via saveIsNewer this session never writes
  // over it, so the sidecar is never cleared while SAVE_KEY still
  // holds it. The tank survives until Finsical is updated.
  if (isNewerSave(raw)) {
    saveIsNewer = true;
    console.warn("tank save is from a newer Finsical; kept as",
                 UNREADABLE_KEY);
    if (claim.owned) stashUnreadable(saveStore, raw);
    return null;
  }
  let s: SavedTank | null = null;
  try {
    const obj = JSON.parse(raw) as { addons?: unknown[] } | null;
    s = parseTank(obj);
    // Whole and intact: nothing to keep aside — except a newer
    // Finsical's copy still kept aside after an older build replaced
    // SAVE_KEY. Keep a copy from a version this build cannot read yet
    // until Finsical is updated; keep a whole copy this build can read
    // when it is newer than the live save and offer it at launch.
    // A sidecar of the same or lower version is stale and dropped.
    if (s && s.addons.length === obj?.addons?.length) {
      const sidecarRaw = readRaw(saveStore, UNREADABLE_KEY);
      if (isNewerSave(sidecarRaw)) {
        newerKeptAside = true;
      } else {
        const sidecar = wholeTank(sidecarRaw);
        if (sidecar !== null && sidecar.v > s.v)
          sidecarOffer = sidecarRaw;
        else if (claim.owned)
          clearUnreadable(saveStore);
      }
      return s;
    }
  } catch { /* unreadable: handled below */ }
  // What loads here saves over SAVE_KEY on the first event or
  // pagehide. Keep the original aside when any of it was unreadable,
  // so a parser bug or a corrupt write can't destroy the user's tank
  // (or some of its add-ons) for good.
  console.warn("tank save not fully readable; kept as",
               SAVE_KEY + ".unreadable");
  if (claim.owned) stashUnreadable(saveStore, raw);
  return s;
}
const saved = loadTank();
const installedAddons: Importable[] = (saved?.addons ?? []).map(sceneryFix);
/** The sentence an import left for this tank, read once and cleared:
 *  it belongs to the launch it was written for. */
const importNote = ((): string | null => {
  try {
    const note = sessionStorage.getItem(IMPORT_NOTE_KEY);
    if (note !== null) sessionStorage.removeItem(IMPORT_NOTE_KEY);
    return note;
  } catch { return null; }
})();
const journal = sanitizeDiary(saved?.journal);

// ---- startup parade (web/boot.ts) ---------------------------------------
// A 90s-Mac boot over the first seconds: black, the smiling fishbowl
// on a grey desktop, restored add-ons marching in along the bottom,
// then a fade to the water. Skipped with nothing to restore, under
// reduced motion, or when the Tank menu turns it off; a click or a
// key skips it outright.
const BOOT_KEY = "finsical:boot";
let bootEnabled = readPreference(BOOT_KEY) !== "off";
let bootT0 = bootEnabled && installedAddons.length > 0 &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ? performance.now() : null;
let bootDoneAt: number | null = null; // elapsed ms when restore settled
const paradeIcons: string[][] = [];   // one icon per restored add-on
function skipBoot(): void {
  if (bootT0 === null) return;
  bootT0 = null;
  requestPaint();
}
// The scenery the user chose: what their latest live install, "Use"
// or Remove put on display. It is saved instead of what happens to be
// showing, so a chosen pack that can't restore on one launch doesn't
// lose its place to whatever the restore chain showed instead.
type SceneryKind = "backdrop" | "gravel";
const sceneryChoice: SceneryChoice = {};
for (const kind of ["backdrop", "gravel"] as const) {
  const url: unknown = (saved?.scenery as SceneryChoice | undefined)?.[kind];
  if (typeof url === "string" && url !== "") sceneryChoice[kind] = url;
}
// A v=1 save keeps writing v=1 until reconcileFish() has run once —
// otherwise an offline first launch would stamp the roster "final"
// before its fish packs could restore.
let rosterComplete = saved?.v !== 1;

// A random seed, so each launch plays a fresh tape rather than the
// same one — tests keep determinism by passing a seed to Sim().
// ?seed=<uint32> pins the tape so a reported oddity can be replayed.
const seedParam = new URLSearchParams(location.search).get("seed");
const seedPinned = seedParam !== null && /^\d{1,10}$/.test(seedParam)
  && Number(seedParam) <= 0xFFFFFFFF;
if (seedParam !== null && !seedPinned)
  console.warn("tank sim: ignoring invalid ?seed= (expected uint32):",
               seedParam);
const simSeed = seedPinned
  ? Number(seedParam) >>> 0
  : (Math.random() * 0x100000000) >>> 0;
// console.log, not debug — Chrome's default filter hides Verbose.
console.log("tank sim seed:", simSeed);
const sim = new Sim(TANK, simSeed);
const audio = new TankAudio(async (name) =>
  (await sndsGet())?.find((record) => record.name === name)?.wav);
// A Mac OS 8 alert brought its own beep (SysBeep); so does ours —
// the game's caution sound when installed, the classic synthesized
// beep when it isn't.
setAlertSound(() => {
  // A sound must never block the alert it belongs to.
  try { audio.alertBeep(); } catch { /* best-effort beep */ }
});
// Hidden (Cmd-H, minimized, background tab): rAF stops and the sim
// freezes, so the ambient loop and the audio device pause with it.
const syncAudioVisibility = (): void => audio.setHidden(document.hidden);
document.addEventListener("visibilitychange", syncAudioVisibility);
syncAudioVisibility();

// Any press on the page is a gesture sound may start from: the case,
// the menu bar and the Turn On Sound button as much as the water.
// Capture phase, so a handler that stops propagation can't swallow
// it; pointerup as well, since a touch only counts once it lifts.
for (const type of ["pointerdown", "pointerup"] as const)
  window.addEventListener(type, () => { if (audio.blocked) audio.unlock(); },
                          { capture: true, passive: true });
// Turn On Sound: offered while the browser holds back sounds the tank
// has loaded (TankAudio.blocked) — never for a tank with no sounds, a
// muted one, or in the apps, which let sound start by itself. The
// press itself unlocks through the listener above; the action covers
// keyboard activation.
const audioHint = document.getElementById("audio-hint") as
  HTMLButtonElement | null;
if (audioHint) pushButton(audioHint, () => audio.unlock());
/** Show or hide Turn On Sound; runs every frame, painted or not, so the
 * button leaves the moment sound starts even on a paused tank. Zen and
 * the startup parade keep the screen to themselves. */
function syncAudioHint(): void {
  if (!audioHint) return;
  const hide = !audio.blocked || zen || bootT0 !== null;
  if (audioHint.hidden !== hide) audioHint.hidden = hide;
}

// The empty-tank hint (web/emptyhint.ts): a quiet line centered on the
// glass when the tank holds no fish and no real (non-placeholder) fish
// has ever been added. Placeholder stand-ins arrive on their own, so
// they don't count as knowing how to stock the tank; once a real fish
// has been present, the hint is earned and never returns. Runs every
// frame like syncAudioHint; the DOM write only happens on change.
const emptyHintEl = document.createElement("div");
emptyHintEl.id = "emptyhint";
emptyHintEl.setAttribute("role", "status");
emptyHintEl.textContent = EMPTY_HINT_TEXT;
emptyHintEl.hidden = true;
document.getElementById("screen")!.appendChild(emptyHintEl);

/** Set once a real fish has been in the tank; the hint never returns
 * after that. Storage is best-effort — a blocked store just means the
 * hint can reappear for a tank that had fish, a minor annoyance. */
const EVER_REAL_FISH_KEY = "finsical:everRealFish";
let everRealFish = (() => {
  try { return localStorage.getItem(EVER_REAL_FISH_KEY) === "1"; }
  catch { return false; }
})();

/** Record that a real fish has been present, if one is. Called every
 * frame; cheap because it early-returns once the flag is set. */
function noteRealFish(): void {
  if (everRealFish) return;
  if (!sim.fish.some(isRealFish)) return;
  everRealFish = true;
  try { localStorage.setItem(EVER_REAL_FISH_KEY, "1"); } catch {}
}

let lastEmptyHintVisible = false;
function syncEmptyHint(): void {
  noteRealFish();
  const visible = emptyHintVisible(sim.fish.length, everRealFish) &&
    !alertOpen() && bootT0 === null && !zen;
  if (visible !== lastEmptyHintVisible) {
    lastEmptyHintVisible = visible;
    emptyHintEl.hidden = !visible;
  }
}
if (saved) {
  // Storage is untrusted: a negative or fractional tick count would
  // re-persist and skew the day cycle.
  if (Number.isFinite(saved.tickCount))
    sim.tickCount = Math.max(0, Math.trunc(saved.tickCount));
  if (saved.aquarium) sim.restoreAquarium(saved.aquarium);
  // Decor art restores asynchronously, after the first life catch-up
  // has already run. Seed the plants' last measured area now; syncCover
  // replaces it with live geometry as each piece lands or leaves.
  if (typeof saved.plantArea === "number" &&
      Number.isFinite(saved.plantArea))
    sim.plantArea = Math.max(0, saved.plantArea);
}
// Species care by pack url: from the save now, from each pack as it
// (re)installs. Fish without a known pack get the stand-in's needs.
const careByPack = new Map<string, SpeciesCare>();
for (const [url, raw] of Object.entries(saved?.care ?? {})) {
  const c = sanitizeCare(raw);
  if (c) careByPack.set(url, c);
}
sim.careOf = (f) =>
  (f.pack !== undefined ? careByPack.get(f.pack) : undefined) ?? DEFAULT_CARE;
// Wall-clock time (ms) the aquarium has been run up to. The tank lives
// on real time like the original — at speed 1 a stomach empties in 18
// hours — so the time since the last save is caught up at launch.
let lifeClock = typeof saved?.savedAt === "number" &&
  Number.isFinite(saved.savedAt) && saved.savedAt <= Date.now()
  ? saved.savedAt : Date.now();
// The water change Tank ▸ Change Water repeats: the last one set in
// Tank Stats (default a fifth of the tank at the heater's temperature).
const CHANGE_KEY = "finsical:waterChange";
interface WaterChange { fraction: number; temp: number }
let waterChangeCfg: WaterChange = (() => {
  const o = readJsonPreference(CHANGE_KEY) as Partial<WaterChange> | null;
  const f = o?.fraction, t = o?.temp;
  if (typeof f === "number" && Number.isFinite(f) &&
      typeof t === "number" && Number.isFinite(t))
    return { fraction: Math.min(0.9, Math.max(0.01, f)),
             temp: Math.min(36, Math.max(16, t)) };
  return { fraction: 0.2, temp: sim.aquarium.heater.target };
})();

// ---- lighting -------------------------------------------------------------
// The demo cycle runs inside the sim; the light timer follows this
// Mac's clock (core/light.ts). The clock is read here and handed to
// the sim, which stays tick-only. Declared this early because
// postState() reads it and runs during module eval.
const LIGHTING_KEY = "finsical:lighting";
let lighting: Lighting = sanitizeLighting(readJsonPreference(LIGHTING_KEY));
// Keep screen on (Android): off unless saved on. Boot only reads the
// flag and hands it to the shell — writing at start would kill the page
// when the store is full or forbidden — so a relaunched app comes back
// the way it was left without a start-up write. The flag is written only
// when the owner changes the switch.
let keepScreenOn = readKeepScreenOn();
applyKeepScreenOnToShell(keepScreenOn);
function setKeepScreenOn(on: boolean): void {
  keepScreenOn = on;
  applyKeepScreenOn(on);
  postState();
}
const minutesOfDay = (d: Date): number =>
  d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
function syncLight(now: Date): void {
  const before = sim.light;
  sim.setLight(lightAt(minutesOfDay(now), lighting));
  // A paused tank runs no ticks, but the timer's light still moves.
  if (sim.light !== before) requestPaint();
}
syncLight(new Date());
/** Merge a partial schedule (prefs pop-up) onto the current one. */
function applyLighting(raw: unknown): void {
  const lampWas = lighting.lamp;
  lighting = sanitizeLighting(raw, lighting);
  if (lighting.lamp !== lampWas) audio.lampSwitch();
  syncLight(new Date());
  requestPaint(); // shows at once, even while no tick runs
  savePreference(LIGHTING_KEY, JSON.stringify(lighting));
  postState();
}
const DEFAULT_FISH: (Partial<Fish> & { x: number; y: number })[] =
  [0, 1, 2, 3].map((i) =>
    ({ x: 40 + i * 60, y: 50 + i * 30,
       facing: (i % 2 ? -1 : 1) as 1 | -1 }));
const roster = (saved?.fish ?? [])
  .filter((f): f is Partial<Fish> & { x: number; y: number } =>
    !!f && Number.isFinite(f.x) && Number.isFinite(f.y))
  .map(restoredFish);
// A saved, deliberately empty v=2 roster stays empty (Empty Tank, or
// every fish removed); only a missing or pre-roster save gets starters.
const keepEmpty = saved?.v === 2 && saved.fish.length === 0;
// A fresh tank's stand-ins, which the starter set replaces when the
// user accepts it on first launch (web/welcome.ts). A saved tank still
// has them when its first session ended before the welcome was
// answered: fish with no species and no pack.
const placeholderIds = new Set<number>();
if (roster.length || keepEmpty) {
  for (const f of roster) {
    const id = sim.addFish(f).id;
    if (!f.species && f.pack === undefined) placeholderIds.add(id);
  }
} else for (const f of DEFAULT_FISH) placeholderIds.add(sim.addFish(f).id);
// Nothing but stand-ins, and at least one (an emptied tank isn't new):
// the welcome is due unless it was answered.
const pristine = placeholderIds.size > 0 &&
  placeholderIds.size === sim.fish.length && installedAddons.length === 0;

// ---- sit report (W-18) ---------------------------------------------------
// After more than a day away, one small window tells what the catch-up
// did, in a neighbour's voice (web/sitreport.ts). Frame 0's runLife
// replays the whole absence and raises the aquarium events, which are
// diverted here; the sim events it raised (births) drain in tickSim and
// are collected while the report is pending — the show gate waits for
// that queue to empty, because a frame can run no tick at all. Every
// line is built from these recorded facts and the live readings —
// nothing is invented, and no save field changes.
const sitAwayMs = saved && typeof saved.savedAt === "number" &&
  Number.isFinite(saved.savedAt) ? Date.now() - saved.savedAt : 0;
const sitHadRoster = roster.length > 0;
// -1: no report due, or already shown; 0: the catch-up frame; 1 and up:
// collecting, waiting for the event queue to drain and a clear moment.
let sitFrame = sitDue(sitAwayMs, sitHadRoster) ? 0 : -1;
let sitShown = false;
const sitEvents: SitEvent[] = [];
const sitSavedMinutes = saved?.aquarium &&
  typeof saved.aquarium.minutes === "number" ? saved.aquarium.minutes : null;

// ---- life clock and notices --------------------------------------------
// Fish that die, fall sick or recover are announced like the original's
// event dialogs; a burst (a long catch-up) folds into one notice.
const pendingNotices: string[] = [];
function collectEvents(): void {
  const ev = sim.aquarium.events.splice(0);
  let feeds = 0;
  for (const e of ev) {
    if (e.kind === "feed") { feeds++; continue; }
    if (e.kind === "recovered") audio.recovery();
    const f = sim.fish.find((x) => x.id === e.fish);
    const name = f?.name || f?.species || "A fish";
    const text = eventText(e, name);
    // The diary keeps what the notices only pass by: a fish falling
    // ill, getting better or dying, named as its keeper knows it and
    // with its cause — written here, in the same frame as the event and
    // before this call's saveTank, so a pagehide save right after a
    // long catch-up still persists the diary line (#608). A death is
    // noted here rather than from the swimmer's "dead" transition, so
    // the cause is at hand. This stands BEFORE the sit-report branch:
    // frame 0's `continue` must not take a death after an absence of
    // more than a day out of the diary (#558 x #608/#575).
    recordMilestone(text, e.fish);
    if (sitFrame === 0) {
      // Frame 0's runLife replayed the whole absence: the sit report
      // tells these in its own voice instead of the folded notice.
      sitEvents.push({ kind: e.kind, name,
        detail: e.kind === "died" ? causeName(e.cause)
                                  : diseaseName(e.disease) });
      continue;
    }
    pendingNotices.push(text);
  }
  // The feeder trips on the aquarium's own clock, so it agrees with hunger
  // at any speed and resumes mid-cycle after a restore. A catch-up burst
  // still drops one pinch — feederDrop's in-water cap keeps it from piling.
  if (feeds && autoFeed && sim.fish.length)
    feederDrop(); // it looks before it feeds: gravel clear, fish hungry
  if (ev.length) { requestPaint(); saveTank(); }
}
function showNotices(): void {
  // The parade owns the canvas: a catch-up death notice waits for the
  // water instead of popping over the desktop.
  if (!pendingNotices.length || alertOpen() || bootActive(bootT0)) return;
  showAlert({ icon: "note", text: noticeText(pendingNotices.splice(0)),
              buttons: [{ title: "OK", default: true, cancel: true }] });
}

/** The sit report: one small window after a long absence, shown once
 *  the two collection frames have passed and no other window owns the
 *  screen. Return closes it (the default button). */
function maybeShowSitReport(): void {
  if (sitFrame < 2 || sitShown) return;
  if (!claim.owned) { sitFrame = -1; return; } // a spectator tab stays quiet
  if (alertOpen() || bootActive(bootT0)) return;
  // The catch-up's sim events (births above all) drain in tickSim, and
  // a frame can run no tick at all: wait for the queue to empty so
  // every event is collected before the report is built.
  if (sim.events.length) return;
  sitShown = true;
  sitFrame = -1;
  const a = sim.aquarium;
  const r = waterReadings(a.water);
  const live = sim.fish.filter((f) => f.state !== "dead");
  const lines = sitReportLines({
    awayMs: sitAwayMs,
    paused,
    events: sitEvents,
    agedMinutes: sitSavedMinutes == null ? null : a.minutes - sitSavedMinutes,
    hadRoster: sitHadRoster,
    feederOn: autoFeed,
    begging: live.filter((f) => sim.isBegging(f)).length,
    liveCount: live.length,
    water: { chlorine: r.chlorine, ammonia: r.ammonia, nitrate: r.nitrate,
             filterDirt: a.filter.dirt, oxygenDeficit: a.oxygenDeficit(),
             temp: a.water.temp, heaterTarget: a.heater.target },
  }, makeRng(simSeed ^ 0x51f7));
  if (!lines.length) return;
  // The report runs longer than a notice: on a machine screen too
  // small to hold it, it takes the whole viewport instead of the
  // desktop, where it is never cut off (web/sitreport.ts measures the
  // threshold). Omitting `bounds` keeps the host's wired placement.
  const screen = alertScreenEl?.getBoundingClientRect();
  const small = !screen || !sitFitsScreen(screen.width, screen.height);
  showAlert({ icon: "note", text: lines.join("\n"),
              ...(small ? { bounds: null } : {}),
              buttons: [{ title: "OK", default: true, cancel: true }] });
}
/** Run the aquarium up to now. Paused, time stands still (the
 * original's speed 0). */
function runLife(): void {
  const now = Date.now();
  if (!paused && now > lifeClock) sim.advanceLife((now - lifeClock) / 1000);
  lifeClock = now;
  collectEvents();
}

// Two same-origin tank tabs would both simulate, both answer every
// mutating bus op, and both write SAVE_KEY — last writer wins and the
// saves interleave. The first tab holds a lease; a second runs the
// tank view-only — sim and render still go, but nothing saves and no
// bus message is answered — until the owner's lease lapses or its
// pagehide releases it, then reloads to take over.
// Lease stolen mid-session: stop saving before the reload — its
// pagehide/visibilitychange saves would write this tab's older tank
// over the new owner's.
/** Local view controls may change; only the owner persists shared preferences. */
function savePreference(key: string, value: string): void {
  if (!claim.owned) return;
  try { localStorage.setItem(key, value); }
  catch { /* storage unavailable */ }
}
/** A stored preference, or null when it is unset or storage is
 * unavailable. Reads don't depend on owning the tank, and both readers
 * are function declarations: module eval calls them (boot, water
 * change, lighting) before this point. */
function readPreference(key: string): string | null {
  try { return localStorage.getItem(key); }
  catch { return null; /* storage unavailable */ }
}
/** A stored JSON preference, or null when it is unset, storage is
 * unavailable or the JSON is corrupt. Callers sanitize the value. */
function readJsonPreference(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) ?? "null"); }
  catch { return null; /* storage or JSON: defaults */ }
}
if (!claim.owned) {
  setInterval(() => { if (claim.ownerGone()) location.reload(); },
              1_500);
  // A crashed owner's lease still reads fresh for up to LEASE_TTL_MS,
  // and this tab takes over as soon as it lapses (the poll above
  // reloads into the claim) — so only an owner still missing after
  // that gets the notice. A web-process crash mustn't flash "already
  // open" on its own reloaded window.
  setTimeout(() => {
    if (!claim.owned && !claim.ownerGone())
      showAlert({
        icon: "note",
        text: "Finsical is already open in another window. This copy is " +
              "view only — it won't save.",
        buttons: [{ title: "OK", default: true, cancel: true }],
      });
  }, LEASE_TTL_MS + 500);
}
// A save from a newer Finsical is unreadable here: say so at launch,
// before anything can change. If an older build replaced the live
// save, say that the newer tank is still kept aside.
if (saveIsNewer) alertNewerSave();
else if (newerKeptAside) alertReplacedNewerSave();
else if (claim.owned && sidecarOffer !== null) offerNewerTank(sidecarOffer);

/** `rec` as saved: a decor record carries where each of its copies
 * stands, in tank order. A record with no copies in the tank (its pack
 * hasn't loaded yet, or failed to) keeps the places it was saved with,
 * so one offline launch can't forget the layout. */
function withPlaces(rec: Importable): Importable {
  const mine = decors.filter((d) => d.pack === rec.url);
  return mine.length ? { ...rec, places: mine.map((d) => d.x) } : rec;
}
function tankSnapshot(): SavedTank {
  return {
    v: rosterComplete ? 2 : 1,
    tickCount: sim.tickCount, waterQuality: sim.waterQuality,
    // Bodies keep fouling the water until removed, including after a restart.
    fish: sim.fish.map(savedFish),
    addons: installedAddons.map(withPlaces),
    scenery: sceneryChoice,
    aquarium: sim.aquarium.toJSON(),
    savedAt: lifeClock,
    care: Object.fromEntries(careByPack),
    plantArea: sim.plantArea,
    journal: [...journal],
  };
}
// A bfcache restore brings back the pre-import page: clearing the
// flag would let its stale tank overwrite the imported SAVE_KEY on
// the next visibilitychange, so reload into the imported tank —
// the same strategy the import flow itself uses.
window.addEventListener("pageshow", (e) => {
  if (e.persisted && suppressSave) location.reload();
});
/** Set while a save write has failed and its caution is up; a later
 * success re-arms it, so each failure streak warns once. */
let saveWarned = false;
/** Tell the keeper the tank is not being persisted — a full or blocked
 * store must never pass silently, or a quit would drop the tank with no
 * word. Once per failure streak, and never stacked on an open alert. */
function noteSaveFailure(): void {
  if (saveWarned || alertOpen()) return;
  saveWarned = true;
  console.warn("tank save failed: storage is full or blocked");
  showAlert({
    icon: "caution",
    text: "Finsical couldn't save the tank — storage is full or " +
          "blocked. The aquarium keeps running, but nothing is kept " +
          "when it closes. Use Export Tank… to keep a copy.",
    buttons: [{ title: "OK", default: true, cancel: true }],
  });
}
/** Persist the tank; true when SAVE_KEY now holds a current save. A
 * spectator never writes the shared save and reports false, so a caller
 * waiting on the answer (the shells' quit save) never mistakes it for a
 * landed write. */
function saveTank(): boolean {
  if (suppressSave) return true; // the import flow wrote SAVE_KEY itself
  // A save from a newer Finsical stays untouched for the whole session
  // — pagehide and the periodic save included. False tells the shells
  // the quit save did not land either.
  if (saveIsNewer) return false;
  // The launch offer is still waiting for a choice: do not promote or
  // overwrite the save the newer sidecar is compared against.
  if (sidecarOffer !== null) return false;
  // Ask the live claim, not the start-time boolean: a tab that just
  // lost its lease (and is reloading because of it) must not write the
  // shared save — a spectator never does either.
  if (!claim.owned) return false;
  const json = JSON.stringify(tankSnapshot());
  // The tank matters more than its autosaves: if the ring leaves no
  // room, give it up (keeping the newest entries that still fit) and
  // write the tank again.
  const ok = writeSaveGivingUpRing(saveStore, json);
  if (ok) {
    saveWarned = false;
    autosave(json);
  } else noteSaveFailure();
  postState(); // panel keeps fresh state even if persistence is off
  return ok;
}

// ---- autosaves (Tank ▸ Revert to…) --------------------------------------
// A ring of the last snapshots in localStorage (web/tanksave.ts), pushed
// at most this often — the snapshot changes with every fish move, so a
// time throttle keeps the ring a history rather than a blur — and always
// before a destructive op, which passes force.
const AUTOSAVE_EVERY_MS = 5 * 60_000;
let lastAutosaveAt = 0;
/** Push one snapshot; false when the write didn't land (full or
 * blocked store). A non-forced push is throttled by autosaveDue —
 * a clock set back counts as the interval having passed, so it can't
 * freeze the ring. */
function autosave(json: string, force = false): boolean {
  const now = Date.now();
  if (!autosaveDue(now, lastAutosaveAt, force, AUTOSAVE_EVERY_MS))
    return true; // throttled: nothing to write
  if (!pushAutosave(saveStore, json, now)) return false;
  lastAutosaveAt = now;
  return true;
}

/** The words when the "as it was" copy could not be written. */
const NO_COPY_TEXT =
  "Finsical couldn't keep a copy of the tank as it was: storage is " +
  "full or blocked.";
function canReplace(): boolean {
  return claim.owned && !suppressSave && !saveIsNewer && sidecarOffer === null;
}

/** Snapshot the tank as it is, then run `step`. When the store has no
 * room for the copy, ask first — Empty Tank, Remove, Revert and fish
 * removal go on without the copy only when the owner says so. */
function withCopyThen(step: () => void): void {
  if (!canReplace()) {
    if (saveIsNewer) alertNewerSave();
    return;
  }
  if (autosave(JSON.stringify(tankSnapshot()), true)) { step(); return; }
  showAlert({
    icon: "caution",
    text: NO_COPY_TEXT,
    buttons: [
      { title: "Go ahead",
        action: (alert) => { alert.close(); if (canReplace()) step(); } },
      { title: "Cancel", default: true, cancel: true },
    ],
  });
}
// ---- tank files -----------------------------------------------------------
// A .fins file is the saved-tank JSON — how an aquarium moves between
// Macs or survives a cleared profile. Add-ons are stored by URL, so an
// imported tank re-downloads its packs on the next launch.
/** What to do with the anchor's href after the click: "keep" leaves it
 * alone (a data: URL or one that stays useful); "revoke" schedules the
 * object URL's release — revoking in the same tick can abort a download
 * where saving starts asynchronously. */
type HrefCleanup = "keep" | "revoke";
/** Click a download anchor. A detached anchor's click() is ignored by
 * some browsers (Firefox, Safari), so append it for the click, then
 * remove. */
function downloadAnchor(href: string, name: string,
                        cleanup: HrefCleanup, revokeMs = 5000): void {
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  if (cleanup === "revoke")
    setTimeout(() => URL.revokeObjectURL(href), revokeMs);
}
/** The tank as a .fins file. The photo backdrop stays out: a tank
 *  file names its add-ons by URL so the next launch fetches them
 *  again, and a photo has no URL: its bytes live only in this
 *  browser's store. A file that named it would import as a Background
 *  row with no picture behind it. */
function exportedTank(): SavedTank {
  const snap = tankSnapshot();
  const scenery = { ...snap.scenery };
  if (scenery.backdrop === PHOTO_STORE_KEY) delete scenery.backdrop;
  return { ...snap, scenery,
           addons: snap.addons.filter((a) => a.url !== PHOTO_STORE_KEY) };
}
function exportTank(): void {
  if (!photoInstalled()) { writeTankFile(); return; }
  showAlert({
    icon: "note",
    text: "Your photo stays on this device. The tank file won’t include " +
          "it. To use it elsewhere, drop the original photo onto the tank there.",
    buttons: [
      { title: "Cancel", cancel: true },
      { title: "Export Tank", default: true,
        action: (alert) => { alert.close(); writeTankFile(); } },
    ],
  });
}

function writeTankFile(): void {
  const json = JSON.stringify(exportedTank(), null, 2);
  // WKWebView ignores <a download>: hand the JSON to the shell for a real
  // NSSavePanel, as takePicture hands it the PNG.
  if (inNativeShell()) {
    bus.post({ op: "saveTank", name: "finsical-tank.fins", json });
    return;
  }
  const blob = new Blob([json], { type: "application/json" });
  const href = URL.createObjectURL(blob);
  downloadAnchor(href, "finsical-tank.fins", "revoke", 10_000);
}

const tankFile = document.createElement("input");
tankFile.type = "file";
tankFile.accept = ".fins,application/json";
tankFile.style.display = "none";
document.body.appendChild(tankFile);
tankFile.addEventListener("change", () => {
  const f = tankFile.files?.[0];
  tankFile.value = ""; // picking the same file twice must re-fire
  if (!f) return;
  // A view-only copy can't take an import — say so instead of dropping
  // the picked file on the floor. Same words as #528's view-only tab;
  // the live check also refuses a tab that has just lost its lease.
  if (!claim.owned) {
    showAlert({
      icon: "note",
      text: "Finsical is already open in another window. This copy is " +
            "view only — it can't import a tank.",
      buttons: [{ title: "OK", default: true, cancel: true }],
    });
    return;
  }
  // Importing over a newer Finsical's save would destroy it — refuse
  // with the same words as at launch.
  if (saveIsNewer) { alertNewerSave(); return; }
  // A saved tank is a few KB of JSON; anything bigger isn't one, and
  // a huge file would freeze the tab in JSON.parse before parseTank
  // ever saw it.
  if (f.size > 5_000_000) {
    showAlert({ icon: "caution",
                text: "That file is too big to be a Finsical tank.",
                buttons: [{ title: "OK", default: true, cancel: true }] });
    return;
  }
  void f.text().then((text) => {
    // Reading the file can outlive the window's lease.
    if (!claim.owned || suppressSave || saveIsNewer || sidecarOffer !== null) return;
    const parsed = parseTank(JSON.parse(text));
    if (!parsed) {
      showAlert({ icon: "caution",
                  text: "That file isn't a Finsical tank.",
                  buttons: [{ title: "OK", default: true, cancel: true }] });
      return;
    }
    // A tank file never carries a photo (see exportedTank), so a
    // record or a choice naming one is dropped here instead of
    // becoming a Background row with no picture behind it.
    const namesPhoto =
      parsed.addons.some((a) => a.url === PHOTO_STORE_KEY) ||
      parsed.scenery?.backdrop === PHOTO_STORE_KEY;
    parsed.addons = parsed.addons.filter((a) => a.url !== PHOTO_STORE_KEY);
    if (parsed.scenery?.backdrop === PHOTO_STORE_KEY)
      delete parsed.scenery.backdrop;
    // The launch path does the rest: roster, add-ons, scenery. Write
    // and reload rather than swap a live tank out from under the sim.
    // The living tank joins the ring first, so Revert to… can bring
    // it back (.bak stays as the second copy). installSave keeps the
    // outgoing tank recoverable under .bak before writing.
    autosave(JSON.stringify(tankSnapshot()), true);
    if (installSave(saveStore, JSON.stringify(parsed)) === "failed") {
      showAlert({ icon: "caution",
                  text: "The tank couldn't be saved — storage is " +
                        "unavailable.",
                  buttons: [{ title: "OK", default: true, cancel: true }] });
      return;
    }
    try {
      if (namesPhoto || photoInstalled())
        sessionStorage.setItem(IMPORT_NOTE_KEY, IMPORT_NOTE_TEXT);
      else sessionStorage.removeItem(IMPORT_NOTE_KEY);
    } catch { /* the note is best-effort */ }
    // Reload fires pagehide/visibilitychange, whose saveTank calls
    // would overwrite the import with a snapshot of the old tank.
    suppressSave = true;
    location.reload();
  }).catch(() => {
    showAlert({ icon: "caution",
                text: "That file couldn't be read as a tank.",
                buttons: [{ title: "OK", default: true, cancel: true }] });
  });
});
function importTank(): void {
  // A view-only tab can't import: the change handler would silently
  // drop the pick. Say so before opening the picker. The decision is
  // a pure function (web/dropcap.ts) so vitest can test it.
  if (importTankDecision(claim.owned) === "view-only-alert") {
    showAlert({ icon: "note",
                text: "This copy of the tank is view only. Import a " +
                      "tank from the window that owns it.",
                buttons: [{ title: "OK", default: true, cancel: true }] });
    return;
  }
  tankFile.click();
}

/** The autosave ring's entries that still parse as a tank, oldest first
 * in time. The buffer is as untrusted as localStorage: a damaged entry is
 * skipped, never installed. */
function revertEntries(): { at: number; json: string }[] {
  const out: { at: number; json: string }[] = [];
  for (const a of readAutosaves(saveStore)) {
    try {
      if (parseTank(JSON.parse(a.json))) out.push(a);
    } catch { /* damaged entry: skip, don't abort the sheet */ }
  }
  // A clock set back or a revert can leave the ring out of time order;
  // the sheet reads in time order.
  return autosavesInTimeOrder(out);
}

/** Tank ▸ Revert to…: a sheet of the ring's dated autosaves; picking one
 * throws away everything since it. */
const REVERT_SHEET_MAX = 10;
function revertTank(): void {
  // A save from a newer Finsical must not be overwritten — not even by
  // a revert.
  if (saveIsNewer) { alertNewerSave(); return; }
  if (!claim.owned) {
    showAlert({
      icon: "note",
      text: "Finsical is already open in another window. This copy is " +
            "view only — it can't revert.",
      buttons: [{ title: "OK", default: true, cancel: true }],
    });
    return;
  }
  const entries = revertEntries();
  if (!entries.length) {
    showAlert({
      icon: "note",
      text: "There's no autosave to revert to yet — the tank keeps one " +
            "every few minutes.",
      buttons: [{ title: "OK", default: true, cancel: true }],
    });
    return;
  }
  // Ten dated actions need the full viewport on a small machine.
  const short = alertWidth(window.innerWidth) < 340;
  showAlert({
    icon: "note",
    bounds: null,
    text: "Revert the tank to an autosave? Everything since then is " +
          "thrown away.",
    buttons: [
      ...entries.slice(-REVERT_SHEET_MAX).map((e) => ({
        title: autosaveLabel(e.at, autosaveSummary(e.json), undefined,
                             short),
        action: () => revertTo(e),
      })),
      { title: "Cancel", cancel: true },
    ],
  });
}

/** Install a picked autosave the way an import installs a .fins file:
 * the live tank joins the ring first (it stays the next revert point) —
 * and when the store has no room for that copy, the owner is asked
 * before the revert goes ahead. Then SAVE_KEY takes the autosave and
 * the page reloads into it. */
function revertTo(e: { at: number; json: string }): void {
  withCopyThen(() => revertNow(e));
}
function revertNow(e: { at: number; json: string }): void {
  if (!writeSave(saveStore, SAVE_KEY, e.json)) {
    showAlert({ icon: "caution",
                text: "The tank couldn't be saved — storage is " +
                      "unavailable.",
                buttons: [{ title: "OK", default: true, cancel: true }] });
    return;
  }
  // Reload fires pagehide/visibilitychange, whose saveTank calls would
  // overwrite the reverted SAVE_KEY with the pre-revert tank.
  suppressSave = true;
  location.reload();
}

window.addEventListener("pagehide", saveTank);
// WKWebView doesn't reliably deliver pagehide on quit; it does
// deliver visibilitychange.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") saveTank();
});
// Every mutation path already calls saveTank() directly, so the
// interval's 10 s cadence only needs to keep client windows fed —
// postState — while a ≥60 s elapsed guard persists clock/position
// drift. localStorage writes drop from 6/min to 1/min of idle
// main-thread serialization instead of hitching a frame on slow
// storage. Monotonic elapsed time, not a tick count or wall clock:
// hidden tabs throttle the interval itself (~1/min under Chrome's
// intensive throttling) so counting fires would stretch the save to
// ~6 min, and a backward NTP step would freeze it just as long.
// (Caveat: some platforms pause this clock during system suspend —
// fine here, since a suspended tab can't mutate state anyway.)
let lastSaveAt = performance.now();
setInterval(() => {
  postState();
  if (performance.now() - lastSaveAt >= 60_000) {
    lastSaveAt = performance.now();
    saveTank();
  }
}, 10_000);

// The canvas box only moves when the machine layout is recomputed —
// cache the bounding rect so per-frame hover work doesn't force a
// layout read every rAF. layoutMachine() drops it; the scroll/resize
// listeners below cover paths that can move the box without a layout
// pass (the page is position:fixed, so this is belt-and-suspenders).
let canvasRect: DOMRect | null = null;
function tankRect(): DOMRect {
  return canvasRect ??= canvas.getBoundingClientRect();
}
// The CRT canvas spans the whole glass; its box is cached the same way.
const crtEl = document.getElementById("crt") as HTMLCanvasElement;
let crtRect: DOMRect | null = null;
function crtClientRect(): DOMRect {
  return crtRect ??= crtEl.getBoundingClientRect();
}
const dropRects = (): void => { canvasRect = null; crtRect = null; };
window.addEventListener("resize", dropRects);
document.addEventListener("scroll", dropRects, { capture: true });

/** True while the tube draws (body.crt, a power-off collapse
 * included): #crt then covers the glass and takes the pointer, and
 * its picture is moved and warped by the geometry pots and the tube,
 * so pointer input maps through the same warp (web/crt.ts). */
const crtMapsPointer = (): boolean => crt?.enabled === true;

/** CSS-pixel pointer coords → the tank-space point the picture shows
 * there; null over the letterbox bars (object-fit: contain inside the
 * element box) or, with the CRT on, over black glass. */
function tankPoint(clientX: number, clientY: number):
    { x: number; y: number } | null {
  if (crtMapsPointer())
    return crtClientToTank(clientX, clientY, crtClientRect(),
                           rasterInGlass(machine), crtCfg, TANK);
  return containPoint(clientX, clientY, tankRect(), TANK);
}

/** The element whose box holds the picture: #crt while the tube
 * draws, else #tank. */
const pictureEl = (): HTMLElement => crtMapsPointer() ? crtEl : canvas;
/** That element's client rect, from the cache — per-frame placement
 * (name tags, the Get Info card) would otherwise force a layout read
 * on every rAF, which is what tankRect()/crtClientRect() exist to
 * avoid. The caches are dropped by dropRects(): resize, scroll,
 * layoutMachine, and a CRT toggle. Anything new that moves or resizes
 * the tank or the glass has to drop them too. */
const pictureRect = (): DOMRect =>
  pictureEl() === crtEl ? crtClientRect() : tankRect();

/** Where a tank point shows, in client px; `r` is pictureEl()'s
 * client rect. The inverse of tankPoint. */
function tankToClient(x: number, y: number, r: DOMRect):
    { x: number; y: number } {
  if (crtMapsPointer())
    return crtTankToClient(x, y, r, rasterInGlass(machine), crtCfg, TANK);
  const m = tankMap(r, TANK);
  return { x: m.ox + x * m.s, y: m.oy + y * m.s };
}

/** The fish under a tank point. None in the air above the waterline:
 * a fin reaching up there only shows dimmed through the air, and a click
 * there feeds. */
function fishAtPoint(p: { x: number; y: number }): Fish | null {
  return isFeedZone(p.x, p.y, waterline) ? null : sim.fishAt(p.x, p.y);
}

// Feed-zone affordance: over the air above the waterline, where a
// click drops food, the cursor becomes a crosshair and the waterline
// brightens (see render()). Hover is re-evaluated every frame from the
// last client point (see frame()), so a resize under a stationary
// pointer can't leave it stale, and the rect comes from tankRect()'s
// cache — a layout read per resize, not per frame.
let overFeedZone = false;
let lastClient: { x: number; y: number } | null = null;
// The mouse's last position, kept separately so a lifting touch can
// hand hover back to a mouse that never moved.
let mouseClient: { x: number; y: number } | null = null;
function setFeedHover(on: boolean): void {
  if (on === overFeedZone) return;
  overFeedZone = on;
  canvas.style.cursor = crtEl.style.cursor = on ? "crosshair" : "";
  requestPaint();
}
function syncFeedHover(): void {
  if (!lastClient || bootActive(bootT0)) { setFeedHover(false); return; }
  const p = tankPoint(lastClient.x, lastClient.y);
  // Paused drops the affordance too — the click below is gated the
  // same way, so the cursor mustn't promise a feed that won't land.
  setFeedHover(p !== null && !paused && !arranging &&
               isFeedZone(p.x, p.y, waterline));
}

// The tank's pointer handlers listen on #tank and on #crt, which
// covers the glass while the tube draws.
// ---- touch long-press for Get Info -------------------------------------
// On touch screens there is no Alt key, so a long press on a fish
// opens the Get Info card the way Option-click does with a mouse. The
// pure decision logic lives in web/touchgesture.ts: a short tap still
// knocks or feeds, a press that moves too far is cancelled, and the
// lift after Get Info opens must not knock. Mouse pointers act on
// pointerdown as before.
interface TouchPress {
  /** Where the press started, tank and client coordinates. */
  point: { x: number; y: number };
  clientX: number;
  clientY: number;
  /** Whether a quick release may feed/knock (false while paused). */
  act: boolean;
  /** The fish the finger started on. A fish may swim away while the
   * hold is being recognized; the press still means that fish, just
   * as an instant ⌥-click means the fish at its click. */
  fish: Fish | null;
  /** The press-and-hold timer, null once fired or cancelled by slop. */
  timer: number | null;
  /** Get Info already answered this hold: no tap on release. */
  info: boolean;
}
const touchPresses = new Map<number, TouchPress>();
let touchGesture: TouchGesture | null = null;
/** How long a mouse press at a touch endpoint may be the browser's
 * compatibility mouse event rather than a real mouse. WebKitGTK has
 * shipped those even when the touch's pointerdown is cancelled. */
const TOUCH_MOUSE_GUARD_MS = 700;
let touchMouseGuard: { until: number; x: number; y: number } | null = null;
function noteTouchForMouseGuard(x: number, y: number): void {
  touchMouseGuard = {
    until: performance.now() + TOUCH_MOUSE_GUARD_MS, x, y,
  };
}
function compatibilityMousePress(e: PointerEvent): boolean {
  if (e.pointerType !== "mouse") return false;
  if (touchPresses.size > 0) return true;
  const guard = touchMouseGuard;
  return guard !== null && performance.now() < guard.until &&
    Math.hypot(e.clientX - guard.x, e.clientY - guard.y) <=
      MOVE_TOLERANCE_PX;
}
function clearTouchTimer(press: TouchPress): void {
  if (press.timer !== null) window.clearTimeout(press.timer);
  press.timer = null;
}
/** The feed-or-knock action, shared by mouse pointerdown and touch
 * pointerup. `p` is in tank coordinates. */
function tankPressAction(p: { x: number; y: number }): void {
  if (isFeedZone(p.x, p.y, waterline)) {
    const pellet = sim.dropFood(p.x);
    if (pellet) {
      audio.feed(panFor(pellet.x, TANK.width));
      splashAt(pellet.x, pellet.y, PUSH.pellet);
    } else {
      noteFoodRefused();
    }
  } else {
    sim.tap(p.x, p.y); audio.tap(p.x, p.y, TANK.width, TANK.height);
    // A rising bubble under the tap pops early — the knock already
    // ripples; this is the toy on top. The nearest bubble inside its
    // drawn radius (plus a finger's worth of slop) wins, so clustered
    // bubbles pop the one the tap actually touched.
    const bi = tapBubble(sim.bubbles, p.x, p.y);
    if (bi >= 0) {
      const [b] = sim.bubbles.splice(bi, 1);
      // The same pop ring the waterline path draws — a tap-pop reads
      // as a pop, not a vanish.
      if (effects.splashes)
        pops.push({ x: b!.x + bubbleOffset(b!.x, b!.y), y: b!.y,
                    age: 0 });
      audio.pop(panFor(b!.x, TANK.width));
    }
    if (effects.splashes) ripples.push({ x: p.x, y: p.y, age: 0 });
    // The glass knock slops the water a little, on the tapped side.
    if (effects.surface) disturbSurface(surface, p.x, PUSH.tap, 8);
    noteGlassTap();
  }
  requestPaint();
}

function onTankDown(e: PointerEvent): void {
  if (bootT0 !== null) { skipBoot(); return; } // a click skips the boot
  if (e.button !== 0) return; // ignore right/middle clicks
  if (compatibilityMousePress(e)) return; // an echo of a touch, not a click
  const p = tankPoint(e.clientX, e.clientY);
  if (!p) return; // letterbox bar
  if (alertOpen()) return; // the alert's scrim covers the tank anyway
  audio.unlock(); // an ⌥-click is a gesture too
  if (e.altKey) {
    // ⌥-click is "Get Info": open the card on the fish under the
    // pointer, or dismiss it when the water is empty.
    const f = fishAtPoint(p);
    if (f) openInfo(f); else closeInfo();
    return;
  }
  // Arranging owns the press: it picks up a piece or does nothing, and
  // runs paused too, since a piece's place is not sim time.
  if (arranging) { grabDecor(e, p); return; }
  // The strip reads on a long press, even while paused — the hover
  // tip reads it then too. A short tap still knocks, on release; a
  // press that drifts was a drag and does nothing. Mouse pointers act
  // on pointerdown as before: they can hover the reading.
  if (e.pointerType === "touch" && e.isPrimary && overThermometer(p) &&
      !anyOverlayOpen()) {
    startThermoPress(e, p);
    return;
  }
  if (e.pointerType === "touch") {
    // Prevent the compatibility mouse events a browser otherwise
    // synthesizes after touchEnd: those would feed or knock again.
    e.preventDefault();
    // Touch has no Alt key to borrow for Get Info. Defer the ordinary
    // tap/feed until release; a finger that stays still long enough
    // opens the card instead. Pausing still blocks the quick action,
    // while the card remains readable over the frozen sim as it does
    // for ⌥-click.
    // Keep the release even if the finger leaves the glass. Touch has
    // implicit capture in current browsers; making it explicit keeps the
    // press from sticking (and mouse input blocked) where that is missing.
    const pointerId = e.pointerId;
    try { (e.currentTarget as HTMLElement).setPointerCapture(pointerId); }
    catch { /* synthetic or already released pointer */ }
    noteTouchForMouseGuard(e.clientX, e.clientY);
    const press: TouchPress = {
      point: p, clientX: e.clientX, clientY: e.clientY,
      act: !paused, fish: fishAtPoint(p), timer: null, info: false,
    };
    touchPresses.set(pointerId, press);
    // Only the primary touch can own the one Get Info card; extra
    // fingers keep their plain tap/feed behavior.
    if (e.isPrimary) {
      touchGesture = touchStart(p.x, p.y, performance.now());
      press.timer = window.setTimeout(() => {
        if (touchPresses.get(pointerId) !== press) return;
        press.timer = null;
        const g = touchGesture;
        if (!g) return;
        const r = touchDecision(g, "timeout", press.point.x,
                                press.point.y, performance.now());
        touchGesture = r.next;
        if (r.decision !== "long-press") return;
        press.info = true;
        if (press.fish && sim.fish.includes(press.fish))
          openInfo(press.fish);
        else closeInfo();
      }, LONG_PRESS_MS);
    }
    return;
  }
  // A paused tank ignores knocks and feeding — the ripples, splashes
  // and pellets would freeze mid-animation and fire all at once on
  // resume. ⌥-click Get Info above still works: the card reads the
  // frozen sim fine.
  if (paused) return;
  tankPressAction(p);
}

function onTankUp(e: PointerEvent): void {
  const press = touchPresses.get(e.pointerId);
  if (!press) return;
  noteTouchForMouseGuard(e.clientX, e.clientY);
  touchPresses.delete(e.pointerId);
  clearTouchTimer(press);
  if (e.isPrimary) touchGesture = null;
  if (!press.info && press.act && !paused && !arranging && !alertOpen())
    tankPressAction(press.point);
}

function onTankCancel(e: PointerEvent): void {
  const press = touchPresses.get(e.pointerId);
  if (!press) return;
  noteTouchForMouseGuard(e.clientX, e.clientY);
  touchPresses.delete(e.pointerId);
  clearTouchTimer(press);
  if (e.isPrimary) touchGesture = null;
}

// ---- the strip's long press -------------------------------------------
// A touch press on the thermometer strip defers the knock so a long
// press can read the strip instead — the way the Get Info long press
// opens the card on the water. The strip check in onTankDown stays
// first, so the reading wins over the card (the strip is on the glass,
// in front of every fish, as tipForPoint already rules).
let thermoPress: { pointerId: number; x: number; y: number;
                   clientX: number; clientY: number; fired: boolean;
                   timer: ReturnType<typeof setTimeout> } | null = null;

function clearThermoPress(): void {
  if (thermoPress) clearTimeout(thermoPress.timer);
  thermoPress = null;
}

function startThermoPress(e: PointerEvent,
                          p: { x: number; y: number }): void {
  clearThermoPress();
  // Capture pointerId now: the event object may be recycled by the
  // time the timer fires, and a recycled event's pointerId can read
  // as a different value.
  const pointerId = e.pointerId;
  const press = { pointerId, x: p.x, y: p.y, clientX: e.clientX,
                  clientY: e.clientY, fired: false,
                  timer: setTimeout(() => {
    if (thermoPress !== press) return;
    press.fired = true;
    readThermometer({ clientX: press.clientX, clientY: press.clientY });
  }, THERMO_PRESS_MS) };
  thermoPress = press;
}

window.addEventListener("pointermove", (e) => {
  const press = thermoPress;
  if (!press || e.pointerId !== press.pointerId) return;
  if (Math.hypot(e.clientX - press.clientX, e.clientY - press.clientY) >
      THERMO_MOVE_PX) clearThermoPress(); // a drag, not a press
});
window.addEventListener("pointerup", (e) => {
  const press = thermoPress;
  if (!press || e.pointerId !== press.pointerId) return;
  clearThermoPress();
  // A tap acts at the press point (where the finger landed, not the
  // lift point); a long press already read, a drifted press did nothing.
  if (!press.fired && !paused && !arranging && !alertOpen())
    tankPressAction({ x: press.x, y: press.y });
});
window.addEventListener("pointercancel", (e) => {
  if (thermoPress?.pointerId === e.pointerId) clearThermoPress();
});

// The nearest calm fish notices the hovering pointer and drifts over
// to look — hunger and panic still outrank curiosity in the sim. The
// pointer's last real move is kept here: a resting pointer loses the
// fish's interest after a while (web/curiosity.ts).
let notice: Notice | null = null;
/** Record a sighting of the primary pointer (null: off the tank) and
 * hand the sim whatever of it is still interesting. */
function seePointer(p: { x: number; y: number } | null): void {
  notice = nextNotice(notice, p, sim.tickCount);
  sim.notice = noticePoint(notice, sim.tickCount);
}

// The laser-pointer toy (bare J): while it is on, a red dot rides the
// pointer over the water and the same notice above gathers the fish,
// so the dot needs no separate lure. It hides over the air strip and
// with the pointer off the picture.
let laserOn = false;
let laser: LaserAim | null = null;
/** The water's top at tank x — the rendered per-column waterline. */
function waterTopAt(x: number): number {
  const i = Math.min(waterline.length - 1, Math.max(0, Math.round(x)));
  return waterline[i] ?? SURFACE;
}
/** Toggle the toy. Turning it on strikes the dot at the pointer's
 * current spot; the arrow goes away over the water (body.laser), so
 * the dot itself is the pointer. */
function setLaser(on: boolean): void {
  const was = laserOn;
  laserOn = on;
  // lastClient, not mouseClient: a touch pointer updates it before the
  // hover-only branch returns, so a keyboard toggle after a finger drag
  // strikes the dot where the finger just was.
  const p = lastClient && tankPoint(lastClient.x, lastClient.y);
  laser = on && p ? laserAim(p, waterTopAt(p.x)) : null;
  laserCursor();
  seePointer(p);
  requestPaint();
  if (laserOn !== was)
    say(laserOn ? "Laser pointer on." : "Laser pointer off.");
}

/** The dot is the pointer only while it shines: over the air strip,
 * off the picture or behind an open overlay there is no dot, so the
 * arrow must come back or the pointer just vanishes (body.laser hides
 * it canvas-wide). */
function laserCursor(): void {
  document.body.classList.toggle("laser",
                                 laser !== null && !anyOverlayOpen());
}

// Hover a fish and its species (and mood) pops up in a little
// balloon — a nod to System 7's Balloon Help.
const fishTip = document.createElement("div");
fishTip.id = "fishtip";
fishTip.style.display = "none";
document.body.appendChild(fishTip);
/** The fish to name under a hovered point — none while Get Info, a
 * menu, the add-on window, a document window or an alert is up, or
 * while the boot parade owns the canvas (the tip would float over
 * them). Arranging owns the pointer the same way: no tips, no laser
 * dot, while it moves decor. */
const anyOverlayOpen = (): boolean =>
  !!(infoCard || importPanel.isOpen || menuOpen() || docOpen() ||
     alertOpen() || bootActive(bootT0) || arranging);
const fishToName = (p: { x: number; y: number }): Fish | null =>
  anyOverlayOpen() ? null : fishAtPoint(p);
const fishTipLabel = (f: Fish): string => {
  const cond = conditionOf(f);
  if (f.life?.dead || f.life?.sick)
    return `${fishLabel(f)} — ${conditionLabel(cond)}`;
  // A weak fish (low health, not yet sick) warns on hover too — the
  // same isWeak check the Overview's status column uses.
  if (isWeak(cond)) return `${fishLabel(f)} — ${conditionLabel(cond)}`;
  return fishLabel(f) +
    (f.state === "drift" ? "" : ` — ${stateLabel(f.state)}`);
};
function conditionOf(f: Fish): { health?: number; sick?: number | null;
                                dead?: number | null; age?: number;
                                lifeSpan?: number } {
  const l = f.life;
  if (!l) return {};
  const care = sim.careOf(f);
  return { health: l.health, sick: l.sick?.disease ?? null,
           dead: l.dead?.cause ?? null, age: l.age,
           lifeSpan: care?.lifeSpan };
}
// Tank coords of the last hover — the frame loop re-checks it so the
// tip doesn't linger when the fish swims away from a parked cursor.
let lastHover: { x: number; y: number } | null = null;
/** Whether it is dark enough for a hovering pointer to light the
 * torch (see render()). */
const torchOn = (): boolean => torchShows(sim.light, nightFloor(lighting));
/** Whether the last frame painted the torch, so leaving the tank
 * repaints to put it out even if the light has changed since. */
let torchLit = false;

/** The hover tip for a tank point: the fish's name, or in the air
 * strip a hint that a click drops food there. fishToName already
 * declines while Get Info, a menu or an alert is up — the hint
 * follows the same rule. */
function tipForPoint(p: { x: number; y: number }): string | null {
  // The thermometer is on the glass, in front of every fish.
  if (overThermometer(p) && !anyOverlayOpen())
    return thermoTip(sim.aquarium.water.temp, sim.aquarium.heater.target);
  // With Fish Names on every fish already wears its tag.
  const f = !namesOn && fishToName(p);
  if (f) return fishTipLabel(f);
  if (anyOverlayOpen()) return null;
  return !paused && isFeedZone(p.x, p.y, waterline)
    ? "Click to feed" : null;
}

function placeTip(e: { clientX: number; clientY: number }): void {
  fishTip.style.display = "";
  // Clamp inside the viewport — the tank usually fills the window,
  // so an unclamped +14 offset clips at the right and bottom edges.
  fishTip.style.left = `${Math.max(4, Math.min(e.clientX + 14,
    innerWidth - fishTip.offsetWidth - 4))}px`;
  fishTip.style.top = `${Math.max(4, Math.min(e.clientY + 14,
    innerHeight - fishTip.offsetHeight - 4))}px`;
}

function onTankMove(e: PointerEvent): void {
  // A finger that travels is dragging, not holding still for Get Info
  // or tapping: cancel the press so its release neither opens the card
  // nor knocks the glass.
  const touchPress = touchPresses.get(e.pointerId);
  if (touchPress?.timer != null &&
      Math.hypot(e.clientX - touchPress.clientX,
                 e.clientY - touchPress.clientY) > MOVE_TOLERANCE_PX) {
    clearTouchTimer(touchPress);
    touchPress.act = false;
    touchGesture = null;
  }
  // Primary-only invariant: lastClient, hover, and curiosity follow the
  // primary pointer. Any other handler that writes lastClient must apply
  // the same guard, since pointerleave ignores non-primary pointers.
  if (!e.isPrimary) return;
  lastClient = { x: e.clientX, y: e.clientY };
  const p = tankPoint(e.clientX, e.clientY);
  seePointer(p);
  if (arranging && !arrangeDrag) arrangeCursor(p);
  // The dot follows the primary pointer on touch too: dragging a
  // finger along the water is the toy's natural gesture.
  if (laserOn) {
    laser = p ? laserAim(p, waterTopAt(p.x)) : null;
    laserCursor();
    requestPaint();
  }
  if (e.pointerType === "touch") return; // no hover on touch
  mouseClient = lastClient;
  lastHover = p;
  // The torch follows the pointer even while no tick runs (paused).
  if (torchOn()) requestPaint();
  const tip = p && tipForPoint(p);
  if (!tip) { fishTip.style.display = "none"; return; }
  fishTip.textContent = tip;
  placeTip(e);
}
function onTankLeave(e: PointerEvent): void {
  // A second finger lifting must not clear the primary pointer's hover:
  // lastClient and the feed crosshair follow the primary only, and
  // syncFeedHover() re-reads lastClient every frame.
  if (!e.isPrimary) return;
  // isPrimary is per pointer *type*: on hybrids the mouse and the first
  // touch are both primary at once, so a finger lifting must not wipe
  // the mouse's hover — restore its position instead.
  if (e.pointerType === "touch") {
    lastClient = mouseClient;
    const mp = mouseClient && tankPoint(mouseClient.x, mouseClient.y);
    seePointer(mp);
    if (laserOn) {
      laser = mp ? laserAim(mp, waterTopAt(mp.x)) : null;
      laserCursor();
      requestPaint(); // the dot moved or went out — even while paused
    }
    return;
  }
  mouseClient = null;
  lastClient = null;
  lastHover = null;
  // The dot left with the pointer — and so must its cursor swap.
  if (laserOn) { laser = null; laserCursor(); requestPaint(); }
  if (torchLit) requestPaint(); // put the torch out, even while paused
  fishTip.style.display = "none";
  setFeedHover(false); // pointer is definitionally off the tank — clear now
  seePointer(null);
}
// Under body.crt the #crt glass (a sibling of #tank) takes the pointer,
// so every tank gesture listens on both surfaces, dblclick included.
const tankSurfaces: readonly HTMLElement[] = [canvas, crtEl];
for (const el of tankSurfaces) {
  el.addEventListener("pointerdown", onTankDown);
  el.addEventListener("pointermove", onTankMove);
  el.addEventListener("pointerup", onTankUp);
  el.addEventListener("pointercancel", onTankCancel);
  el.addEventListener("pointerleave", onTankLeave);
}

// ---- Arrange Decorations ------------------------------------------------
// Tank > Arrange Decorations: while it is on, every plant and accessory
// wears a dotted marquee and a press on one drags it sideways along the
// floor; a press elsewhere does nothing, so arranging never knocks or
// feeds. Depth stays as it was. Escape puts a piece in hand back, then
// ends the mode. A session mode: it is not saved.
let arranging = false;
/** The piece in hand: the pointer holding it, where on the piece it
 * was grabbed and where it stood, for Escape. Held by reference, not
 * index: a Remove mid-drag shifts the indices. */
let arrangeDrag: { d: Decor; pointerId: number; grabDx: number;
                   startX: number } | null = null;
/** Tank px around a press that still grab a piece: a one-pixel stem is
 * hard to hit, and a fingertip covers more than a mouse pointer. */
const GRAB_SLOP_MOUSE = 2;
const GRAB_SLOP_TOUCH = 5;

/** Turn arranging on or off; returns the new flag for the native
 * menu's checkmark. A view-only tab can't (its moves would never
 * save), nor can an empty floor: each refusal says why. */
function setArrange(on: boolean): boolean {
  if (on === arranging) return arranging;
  if (on && !claim.owned) {
    dropSay("This copy of the tank is view only.");
    return false;
  }
  if (on && !decors.length) {
    dropSay("There's nothing to arrange yet. Add plants or accessories" +
            " with Import Add-ons.");
    return false;
  }
  if (!on) endArrangeDrag(true);
  arranging = on;
  if (on) {
    setFeedHover(false);
    fishTip.style.display = "none";
    const done = inNativeShell() ? "choose Arrange Decorations again"
      : "choose Stop Arranging in the Tank menu";
    // From the top: the hint must not cover the pieces it is about.
    dropSay(`Drag a plant or accessory to move it. When you're done,` +
            ` press Esc or ${done}.`, "top");
  }
  arrangeCursor(lastClient && tankPoint(lastClient.x, lastClient.y));
  laserCursor(); // the dot stands down while arranging, and comes back
  requestPaint();
  postState();
  return arranging;
}

/** The art `d` shows this tick: what a press should feel for. */
const shownFrame = (d: Decor): HTMLCanvasElement =>
  d.frames[decorFrame(sim.tickCount, d.frames.length, d.phase)]!;
/** Each decor frame's opaque pixels, read once: a press tests the art,
 * not its box, so a plant's clear corners don't hide the one behind. */
const decorMasks = new WeakMap<HTMLCanvasElement, Uint8Array>();
function solidAt(cv: HTMLCanvasElement, x: number, y: number): boolean {
  let m = decorMasks.get(cv);
  if (!m) {
    const c = cv.getContext("2d");
    if (!c) return true; // unreadable art: the box will do
    const px = c.getImageData(0, 0, cv.width, cv.height).data;
    m = new Uint8Array(cv.width * cv.height);
    for (let i = 0; i < m.length; i++) m[i] = px[i * 4 + 3]! > 0 ? 1 : 0;
    decorMasks.set(cv, m);
  }
  return m[y * cv.width + x] === 1;
}
/** The piece under tank point `p`, frontmost first, or -1. Sway is
 * left out: it moves the art by a pixel or two, inside the slop. */
function decorAt(p: { x: number; y: number }, slop: number): number {
  const shown = decors.map(shownFrame);
  const boxes = decors.map((d, i) => {
    const f = shown[i]!;
    return { x0: decorX(d, f.width), y0: TANK.height - DECOR_FLOOR - f.height,
             w: f.width, h: f.height, depth: d.depth };
  });
  return pickDecor(boxes, p.x, p.y, slop,
                   (i, x, y) => solidAt(shown[i]!, x, y));
}
/** The pointer over the glass while arranging: an open hand over a
 * piece, a closed one while a piece is in hand, the arrow elsewhere.
 * Off, the feed crosshair takes the cursor back (syncFeedHover). */
function arrangeCursor(p: { x: number; y: number } | null): void {
  const c = !arranging ? ""
    : arrangeDrag ? "grabbing"
    : p && decorAt(p, GRAB_SLOP_MOUSE) >= 0 ? "grab" : "";
  canvas.style.cursor = crtEl.style.cursor = c;
}

function grabDecor(e: PointerEvent, p: { x: number; y: number }): void {
  // The pointer holding a piece presses again: its release went
  // missing, so the piece stays where it was last seen.
  if (arrangeDrag?.pointerId === e.pointerId) endArrangeDrag(true);
  if (!e.isPrimary || arrangeDrag) return; // one piece, one pointer
  const i = decorAt(p, e.pointerType === "touch" ? GRAB_SLOP_TOUCH
                                                 : GRAB_SLOP_MOUSE);
  if (i < 0) return;
  const d = decors[i]!;
  arrangeDrag = { d, pointerId: e.pointerId, grabDx: p.x - d.x,
                  startX: d.x };
  e.preventDefault();
  arrangeCursor(p);
  requestPaint(); // the marquee starts marching, even while paused
}
/** Move `decors[i]`'s cover to where the piece now stands. In place,
 * not syncCover(): a fish hiding behind the piece keeps its cover,
 * which the sim checks by identity, and moves along with it. */
function moveCover(i: number): void {
  const c = sim.cover[i];
  if (!c) return;
  const next = coverOf(decors[i]!);
  c.x0 = next.x0;
  c.x1 = next.x1;
}
function dragDecorTo(e: PointerEvent): void {
  const g = arrangeDrag;
  if (!g) return;
  const i = decors.indexOf(g.d);
  if (i < 0) { endArrangeDrag(false); return; } // removed mid-drag
  // Over a letterbox bar or the CRT's black glass the piece holds
  // where it last was.
  const p = tankPoint(e.clientX, e.clientY);
  if (!p) return;
  g.d.x = clampCenter(p.x - g.grabDx, g.d.frames[0]!.width, TANK.width);
  moveCover(i);
  requestPaint();
}
/** Let go of the piece in hand: where it is (`commit`), saving the
 * move, or back where it was picked up. */
function endArrangeDrag(commit: boolean): void {
  const g = arrangeDrag;
  if (!g) return;
  arrangeDrag = null;
  const i = decors.indexOf(g.d);
  if (i >= 0 && !commit) {
    g.d.x = g.startX;
    moveCover(i);
  } else if (i >= 0) {
    g.d.placed = true;
    if (g.d.x !== g.startX) saveTank();
  }
  arrangeCursor(lastClient && tankPoint(lastClient.x, lastClient.y));
  requestPaint();
}
// The drag follows the pointer past the glass's edge, so it listens on
// the window, keyed by pointer id (the menubar's window drag does the
// same). A mouse or pen release the page never saw, because the system
// took the pointer, ends the drag where the piece stands. An alert that
// opens mid-drag owns the pointer: the piece goes back rather than
// landing, and saving, where the scrim hides it.
window.addEventListener("pointermove", (e) => {
  if (arrangeDrag?.pointerId !== e.pointerId) return;
  if (alertOpen()) { endArrangeDrag(false); return; }
  if (e.pointerType !== "touch" && !(e.buttons & 1)) {
    endArrangeDrag(true);
    return;
  }
  dragDecorTo(e);
});
window.addEventListener("pointerup", (e) => {
  if (arrangeDrag?.pointerId !== e.pointerId) return;
  if (alertOpen()) { endArrangeDrag(false); return; }
  dragDecorTo(e);
  endArrangeDrag(true);
});
// The system took the gesture: the piece goes back.
window.addEventListener("pointercancel", (e) => {
  if (arrangeDrag?.pointerId === e.pointerId) endArrangeDrag(false);
});
window.addEventListener("blur", () => endArrangeDrag(true));

// ---- fish Get-Info card -------------------------------------------------
// A tiny Mac window that follows the ⌥-clicked fish — its name, hunger
// and mood. Closed by its close box, Escape, an ⌥-click on empty water,
// or the fish leaving the tank. Clicking the name renames the fish.
// Bare I opens it from the keyboard too, walking the tank fish by fish.
let infoCard: {
  root: HTMLElement; name: HTMLElement; kind: HTMLElement;
  health: HTMLElement; hunger: HTMLElement; mood: HTMLElement;
  family: HTMLElement; fish: Fish;
  /** The rename field, while the name is being edited. */
  edit: HTMLInputElement | null;
  /** The card's cached box — measured only when its text changes. */
  box: CardBox;
} | null = null;
/** The fish the last keyboard Get Info press showed, so the next press
 * walks on from it — including a card Alt-click opened. */
let infoKeyId: number | null = null;
/** What held focus when the card opened; a keyboard close gives it
 * back, the way alert.ts returns focus to a dialog's opener. */
let infoOpener: HTMLElement | null = null;

/** Give `f` the name `raw` (cleaned; blank clears it back to the
 * species) and save. From the Get Info card and Overview's Rename. */
function renameFish(f: Fish, raw: unknown): void {
  const name = cleanFishName(raw);
  if (name === f.name) return;
  if (name === undefined) delete f.name;
  else f.name = name;
  saveTank(); // also pushes the new name to Overview and Stats
  requestPaint(); // tags relabel at once, even while paused
}

/** Swap the card's title for a text field holding the fish's name.
 * Return or leaving the field keeps the edit; Escape drops it. */
function editInfoName(): void {
  const card = infoCard;
  if (!card || card.edit) return;
  const input = document.createElement("input");
  input.type = "text";
  input.className = "finedit";
  input.value = card.fish.name ?? "";
  // Empty, the fish goes by its species: say so where the name goes.
  input.placeholder = card.fish.species || "Fish";
  // UTF-16 units, not characters: room for NAME_MAX of anything, and
  // cleanFishName makes the exact cut.
  input.maxLength = NAME_MAX * 2;
  input.spellcheck = false;
  input.autocomplete = "off";
  input.setAttribute("aria-label", "Fish name");
  let done = false;
  const finish = (keep: boolean): void => {
    if (done) return;
    done = true;
    if (keep) renameFish(card.fish, input.value);
    card.edit = null;
    card.name.textContent = fishLabel(card.fish);
    if (input.isConnected) input.replaceWith(card.name);
    card.box.invalidate(); // the field and the name differ in width
    if (infoCard === card) layoutInfo();
  };
  input.addEventListener("keydown", (e) => {
    // Typing a name mustn't feed the fish (F) or toggle the lamp (L):
    // the tank's bare-key shortcuts listen on window.
    e.stopPropagation();
    if (e.isComposing) return; // Return picks an IME candidate
    const keep = e.key === "Enter" ? true : e.key === "Escape" ? false : null;
    if (keep === null) return;
    e.preventDefault();
    finish(keep);
    // Ended from the keyboard: keep the keyboard's place on the card.
    if (infoCard === card) card.name.focus({ preventScroll: true });
  });
  input.addEventListener("blur", () => finish(true));
  card.edit = input;
  card.name.replaceWith(input);
  card.box.invalidate(); // the field is wider than the name button
  input.focus({ preventScroll: true });
  input.select();
}

function closeInfo(): void {
  const card = infoCard;
  if (!card) return;
  // Focus inside a card that leaves the page would drop to <body>;
  // hand it back to whatever opened the card, as alerts do.
  const hadFocus = card.root.contains(document.activeElement);
  card.root.remove();
  infoCard = null;
  if (hadFocus && infoOpener?.isConnected)
    infoOpener.focus({ preventScroll: true });
  infoOpener = null;
  laserCursor(); // the card no longer hides the dot
  requestPaint(); // the fish's name tag comes back, even while paused
}

/** Bare I: open the card without a mouse, walking the tank. Each
 * press shows the next fish (wrapping), so every fish's health,
 * hunger and mood are reachable by keyboard; Escape closes and gives
 * focus back. The card itself is the announcement — focus lands on
 * its title button, which names the fish. */
function cycleInfo(): void {
  const current = infoCard ? infoCard.fish.id : infoKeyId;
  const id = nextInfoFish(sim.fish.map((f) => f.id), current);
  if (id === null) {
    dropSay("There are no fish in the tank to inspect.");
    return;
  }
  const f = sim.fish.find((x) => x.id === id)!;
  infoKeyId = id;
  openInfo(f);
  infoCard?.name.focus({ preventScroll: true });
}

function openInfo(f: Fish): void {
  if (zen) setZen(false); // the card is chrome — show it, leave zen
  closeInfo();
  // Remember what held focus (closeInfo may have just restored the
  // previous card's opener): a keyboard close hands it back.
  infoOpener = document.activeElement as HTMLElement | null;
  fishTip.style.display = "none"; // the card says more
  const root = document.createElement("div");
  root.className = "finfo";
  const title = document.createElement("div");
  title.className = "fintitle";
  const close = document.createElement("button");
  close.className = "finclose";
  close.type = "button";
  close.setAttribute("aria-label", "Close");
  close.addEventListener("click", () => closeInfo());
  // A button, so the keyboard can reach the rename too.
  const name = document.createElement("button");
  name.type = "button";
  name.className = "finname";
  name.title = "Click to rename";
  name.textContent = fishLabel(f);
  name.addEventListener("click", editInfoName);
  title.append(close, name);
  const body = document.createElement("div");
  body.className = "finbody";
  // The species, once a name has taken its place in the title.
  const kind = document.createElement("div");
  // Health and hunger get a line each: together they wrapped in the
  // narrow card and left the hunger figure on a line of its own.
  const health = document.createElement("div");
  const hunger = document.createElement("div");
  const mood = document.createElement("div");
  const family = document.createElement("div");
  family.className = "finfamily";
  body.append(kind, health, hunger, mood, family);
  root.append(title, body);
  // A press on the card is on the card — never feed or tap through it.
  root.addEventListener("pointerdown", (e) => e.stopPropagation());
  // On body, not #screen: #screen's stacking context paints under
  // #machine, so a card inside it slid under the glass reflections.
  document.body.appendChild(root);
  infoCard = { root, name, kind, health, hunger, mood, family, fish: f,
              edit: null, box: new CardBox() };
  // The card gates the dot like the other overlays — the arrow comes
  // back until the card closes, not just on the next pointer move.
  laserCursor();
  // Position now, not next frame: unpositioned the card would paint
  // once at its in-flow default (the end of body) before landing.
  layoutInfo();
}

/** Reposition the card over its fish and refresh its live lines.
 * Runs every frame from frame() while a card is open; the fish's
 * removal closes it. */
function layoutInfo(): void {
  const card = infoCard;
  if (!card) return;
  const f = card.fish;
  if (!sim.fish.includes(f)) { closeInfo(); return; }
  // Fixed on body, so card space is viewport coordinates.
  const r = pictureRect();
  const at = tankToClient(f.x, f.y, r);
  // The card's box changes only when its text does (or the rename
  // field opens), so the CardBox measures it then — not every frame.
  // A layout read here forces a synchronous layout whenever anything
  // else wrote styles since the last frame (a pointermove positioning
  // the fish tip, say), which is what made an open card cost a layout
  // per frame.
  const { w: cw, h: ch } = card.box.get(() => ({
    w: card.root.offsetWidth, h: card.root.offsetHeight,
  }));
  let px = at.x - cw / 2;
  let py = at.y - ch - 8;
  if (py < r.top) py = at.y + 16; // too near the surface: go under
  // Clamp inside the picture's rect (the tank, or the glass with the
  // CRT on): the card can't slide under the case's bezel edge or off
  // the window.
  // Whole pixels: on a fractional origin the bitmap text smears.
  card.root.style.left =
    `${Math.round(Math.max(r.left, Math.min(px, r.right - cw)))}px`;
  card.root.style.top =
    `${Math.round(Math.max(r.top, Math.min(py, r.bottom - ch)))}px`;
  // A body has a cause of death instead of health and hunger.
  const health = f.life?.dead ? conditionLabel(conditionOf(f))
    : `Health ${f.life?.health ?? 100}%`;
  const hunger = f.life?.dead ? "" : `Hunger ${Math.round(f.hunger * 100)}%`;
  const mood = moodLine(conditionOf(f), stateLabel(f.state));
  // A rename from Overview lands here too. The title waits while the
  // field is up, so the edit isn't overwritten under the typing.
  // Every write below can resize the card, so each one marks the
  // cached box stale for the next frame's single re-measure.
  let changed = false;
  const label = fishLabel(f);
  if (!card.edit && card.name.textContent !== label) {
    card.name.textContent = label;
    changed = true;
  }
  const kind = f.name ? f.species || "Fish" : "";
  if (card.kind.textContent !== kind) {
    card.kind.textContent = kind;
    changed = true;
  }
  if (card.kind.hidden !== !kind) {
    card.kind.hidden = !kind;
    changed = true;
  }
  if (card.health.textContent !== health) {
    card.health.textContent = health;
    changed = true;
  }
  if (card.hunger.textContent !== hunger) {
    card.hunger.textContent = hunger;
    changed = true;
  }
  if (card.hunger.hidden !== !hunger) {
    card.hunger.hidden = !hunger;
    changed = true;
  }
  if (card.mood.textContent !== mood) {
    card.mood.textContent = mood;
    changed = true;
  }
  if (card.mood.hidden !== !mood) {
    card.mood.hidden = !mood;
    changed = true;
  }
  let family = "";
  if (!f.life?.dead) {
    family = f.sex === "female" ? "Female" : "Male";
    if (f.pregnant) {
      const due = sim.aquarium.minutes - f.pregnant.since >= GESTATION_MINUTES;
      family += due && sim.fish.length >= FISH_CAP
        ? " · Pregnant, waiting for room" : " · Pregnant";
    }
    if (f.parents) {
      const names = f.parents.map((id) => {
        const parent = sim.fish.find((x) => x.id === id);
        return parent ? fishLabel(parent) : `#${id}`;
      });
      family += `\nParents: ${names[0]} & ${names[1]}`;
    }
  }
  if (card.family.textContent !== family) {
    card.family.textContent = family;
    changed = true;
  }
  if (card.family.hidden !== !family) {
    card.family.hidden = !family;
    changed = true;
  }
  if (changed) card.box.invalidate();
}

// The window changing (zoom, a display's scale, font metrics settling)
// can resize the card without any text write: re-measure next frame.
window.addEventListener("resize", () => {
  if (infoCard) infoCard.box.invalidate();
});
// The bitmap fonts load asynchronously; a card opened before they
// settle would keep a box measured against the fallback font.
void document.fonts?.ready.then(() => {
  if (infoCard) infoCard.box.invalidate();
});

// A knocking spree gets the public aquarium's sign (web/scold.ts).
const SCOLD_KEY = "finsical:scoldSign";
const SCOLD_CLEAR_MS = 4_200;
let scoldTimer: ReturnType<typeof setTimeout> | undefined;
let glassTaps: number[] = [];
let scoldedAt: number | null = null;
let scoldOn = readPreference(SCOLD_KEY) !== "off";
function noteGlassTap(): void {
  if (!scoldOn) return;
  const now = performance.now();
  glassTaps = [...recentTaps(glassTaps, now), now];
  if (!shouldScold(glassTaps, now, scoldedAt)) return;
  scoldedAt = now;
  glassTaps = [];
  // Keep the live region mounted: a non-modal reminder must still be announced.
  const banner = document.getElementById("scold-banner")!;
  banner.textContent = "Please don't tap on the glass: it frightens the fish.";
  banner.classList.add("is-active");
  clearTimeout(scoldTimer);
  scoldTimer = setTimeout(() => {
    banner.classList.remove("is-active");
    banner.textContent = "";
  }, SCOLD_CLEAR_MS);
}

// With hints on, a refused feed (the tank already holds MAX_UNEATEN
// pellets) says why, at most once a minute. Hints are opt-in: off, a
// refused feed is silent.
const HINTS_KEY = "finsical:hints";
let hintsOn = readPreference(HINTS_KEY) === "on";
let foodRefusedAt = -Infinity; // first refusal always shows
function noteFoodRefused(): void {
  if (!hintsOn) return;
  const now = performance.now();
  if (now - foodRefusedAt < 60_000) return;
  foodRefusedAt = now;
  showAlert({ icon: "note",
              text: "The fish still have uneaten food. Let them finish " +
                    "before feeding again.",
              buttons: [{ title: "OK", default: true, cancel: true }] });
}

// ---- sprite loading ----------------------------------------------------
// Drop an emitted .azpack into web/pack/ (manifest.json at its root), or
// drag the folder onto the window, and real Aquazone sprites replace the
// placeholder fish.
// The adult swim ring per imported pack; fish bind to their own pack's
// or species' sheet so a tank can mix species.
let fishSheets: SpriteSheet[] = [];
function usePack(pack: { sheets: Map<string, SpriteSheet>;
                         manifest?: AzpackManifest },
                 read?: (path: string) => Promise<Uint8Array>): number {
  const sheet = pickDrawableSheet(pack.sheets.values());
  if (sheet) {
    fishSheets.push(sheet);
    // A new sheet can resolve a fish whose binding was out of range.
    for (const f of sim.fish) bindExtents(f);
  }
  if (pack.manifest && read)
    void audio.load(read, pack.manifest)
      .then(() => audio.startAmbient())
      .catch((e) => console.warn("audio load failed:", e));
  return sheet ? fishSheets.length - 1 : -1;
}

/** Whether a spawn honors FISH_CAP. Healing a pre-cap roster bypasses
 * it: those fish were installed before the cap existed. */
type CapRule = "enforce" | "bypass";

/** Why the tank refuses `fish` new fish, or null when there is room.
 * Both install paths (the in-page panel and the Import Add-ons window)
 * ask this before fetching, so neither reports a fish that never
 * spawns; the Import Add-ons path asks again with the add-on's real
 * fish count once it has fetched. */
function fishRefusal(section: string, fish = 1): string | null {
  if (section !== "fish") return null;
  return capRefusal(sim.fish.length, fish, FISH_CAP);
}

/** A newly installed fish pack adds one fish bound to its sheet —
 * "Add again" adds another of the same species. `pack` is the add-on's
 * install URL: the precise identity when packs share a species name.
 * Returns the new fish, or null when the tank is already full. */
function spawnFish(sheetIdx: number, species: string, pack?: string,
                   cap: CapRule = "enforce", entry?: string): Fish | null {
  const facing = Math.random() < 0.5 ? 1 : -1;
  const x = 60 + Math.random() * (TANK.width - 120);
  // addFish owns the cap refusal; SPAWN_HUNGER is its default too.
  const f = sim.addFish({
    x,
    // New fish enter through the surface, where the splash below lands
    // — not mid-tank, which read as a pop-in. A little vy sells the
    // drop until steering takes over.
    y: FOOD_ENTRY_Y + 6 + Math.random() * 14,
    vy: 0.4,
    facing: facing as 1 | -1,
    heading: facing > 0 ? 0 : Math.PI,
    cruise: 1.1 + Math.random() * 0.7,
    sheetIdx, species,
    ...(pack !== undefined ? { pack } : {}),
    ...(entry !== undefined ? { entry } : {}),
  }, cap);
  if (!f) return null;
  bindExtents(f);
  // A new fish enters through the surface — pair the splash sound
  // with droplets where it went in.
  splashAt(x, FOOD_ENTRY_Y, PUSH.newFish);
  saveTank();
  requestPaint();
  return f;
}

/** A drop-time spawn: splash on success, say why on refusal — after
 * the idx guard, spawnFish only declines a full tank. Drops have no
 * panel to ack, so the explanation goes to the console. `pack` records
 * which add-on the fish came from so removeAddon can find it. */
function spawnFromDrop(idx: number, species: string,
                       pack?: string): Fish | null {
  if (idx < 0) return null;
  const f = spawnFish(idx, species, pack);
  if (f) audio.splash(panFor(f.x, TANK.width));
  else console.warn(`Tank is full — ${FISH_CAP} fish max. ` +
    "Release one from Tank Overview first.");
  return f;
}

// Biggest pack image large enough to matter becomes the tank backdrop —
// tiny fish portraits/icons are skipped. Wide, short images (Aquazone
// .grv beds are ~6:1) become the gravel strip instead.
// `src` records which add-on provided the art ("" = bundled/dropped) so
// the overview can remove a pack's visuals again.
// Picks are kept per source pack so removing the current winner falls
// back to an earlier pack instead of leaving the tank bare.
const backdropByPack = new Map<string, HTMLCanvasElement>();
const gravelByPack = new Map<string, HTMLCanvasElement>();
let backdropCv: HTMLCanvasElement | null = null;
let backdropSrc = "";
let gravelCv: HTMLCanvasElement | null = null;
let gravelSrc = "";
// Scenery is fitted once at import so render() stays a 1:1 blit:
// backdrops cover-crop to the tank frame (no aspect distortion,
// no per-frame scale), gravel pre-scales to tank width.
// NOTE: these caches bake in the TANK dims (a fixed 320x200
// logical resolution) — a dynamic TANK would need them rebuilt.
function fitBackdrop(img: IndexedImage): HTMLCanvasElement {
  const src = imageCanvas(img, true);
  const r = coverCrop(src.width, src.height, TANK.width, TANK.height);
  // Whole texels: a fractional source rect starts mid-texel and
  // browsers disagree on sampling it with smoothing disabled.
  const sx = Math.round(r.sx), sy = Math.round(r.sy);
  const sw = Math.min(Math.round(r.sw), src.width - sx);
  const sh = Math.min(Math.round(r.sh), src.height - sy);
  const out = document.createElement("canvas");
  out.width = TANK.width; out.height = TANK.height;
  const c = out.getContext("2d")!;
  c.imageSmoothingEnabled = false; // keep the crunch
  c.drawImage(src, sx, sy, sw, sh, 0, 0, out.width, out.height);
  return out;
}
function fitGravel(img: IndexedImage): HTMLCanvasElement {
  const src = imageCanvas(keyToZero(img, gravelKey(img)), false);
  const out = document.createElement("canvas");
  out.width = TANK.width;
  out.height = gravelStripHeight(src.width, src.height, TANK.width);
  const c = out.getContext("2d")!;
  c.imageSmoothingEnabled = false; // keep the crunch
  // A capped strip draws its top rows — the gravel's visible surface —
  // at the same scale, rather than stretching or swallowing the tank.
  const srcH = Math.min(src.height,
                        out.height * src.width / TANK.width);
  c.drawImage(src, 0, 0, src.width, srcH, 0, 0, out.width, out.height);
  return out;
}
/** Whether art a pack just loaded goes on display. A live install
 * always shows; a restore shows the chosen pack's art, or any when
 * nothing is chosen, so a launch doesn't show each restored backdrop
 * in turn before the chosen one lands. */
function showsOnLoad(kind: SceneryKind, src: string, live: boolean): boolean {
  const chosen = sceneryChoice[kind];
  return live || chosen === undefined || chosen === src;
}
function pickBackdrop(images: Iterable<IndexedImage>, src: string,
                      live: boolean): void {
  let best: IndexedImage | null = null;
  let gravel: IndexedImage | null = null;
  for (const img of images) {
    if (isGravelImage(img, TANK.width)) { if (!gravel || img.w > gravel.w) gravel = img; continue; }
    if (!isBackdropImage(img, TANK)) continue;
    if (!best || img.w * img.h > best.w * best.h) best = img;
  }
  // Fit first, then delete-then-set (fitThenReplace): a throwing fit
  // leaves the old entry — and the canvas currently on screen — in
  // place instead of losing the picture.
  if (best) fitThenReplace(backdropByPack, src, best, fitBackdrop);
  if (gravel) fitThenReplace(gravelByPack, src, gravel, fitGravel);
  // A pack with no qualifying art leaves the current winner in place.
  if (best && showsOnLoad("backdrop", src, live)) {
    backdropCv = backdropByPack.get(src)!; backdropSrc = src;
  }
  if (gravel && showsOnLoad("gravel", src, live)) {
    gravelCv = gravelByPack.get(src)!; gravelSrc = src;
  }
}

// ---- F-42: own photo as backdrop -------------------------------------
// A dropped PNG/JPEG/GIF becomes the tank backdrop: decoded with
// EXIF orientation respected, cover-cropped to the tank frame, and
// quantized to the Mac's 256 system colours with a Bayer 8x8 ordered
// dither (web/photo.ts). The finished indexed picture is stored in
// IndexedDB beside the packs (one at a time) so it survives a restart.
//
// The photo is a first-class scenery add-on: it records in
// installedAddons under PHOTO_STORE_KEY, so it stands in the Add-ons
// list, removes in one step, is chosen again in Overview, and
// sweepDroppedFiles cannot take it for an orphan.
//
// Five things together say "a photo backdrop is installed": its bytes
// in the store, its add-on record, its art in backdropByPack, the
// scenery choice, and the one undo that takes it back. This section
// owns all five and nothing else writes them for the photo's key, so
// they cannot drift apart into a photo that shows without a record, a
// record with no picture behind it, or art a later Remove brings back.

/** The serialized form of a stored photo (JSON in IndexedDB). */
interface SerializedPhoto {
  w: number; h: number;
  palette: [number, number, number][];
  idx: number[];
}

const PHOTO_STORE_KEY = "local:photo-backdrop";

/** The backdrop state before the last photo drop, for one undo.
 *  photoBytes/photoName are set when the previous backdrop was itself
 *  a photo: its stored bytes are the only copy of it, so the undo
 *  puts them back. */
interface OldBackdrop {
  cv: HTMLCanvasElement | null;
  src: string;
  photoBytes?: Uint8Array;
  photoName?: string;
}
let oldBackdrop: OldBackdrop | null = null;

/** Bumped when the photo is taken away (Empty Tank, Remove, undo). A
 *  drop that began before the bump must not commit afterwards. */
let photoWipes = 0;

/** Photo drops are numbered as they arrive, and the newest one wins
 *  whichever is read first: a drop commits unless a later one has. */
let photoDrops = 0;
let photoCommitted = 0;

/** One photo drop: its number, and the wipes seen when it began. */
interface PhotoTicket { drop: number; wipes: number; }

function photoCurrent(t: PhotoTicket): boolean {
  return canReplace() && t.wipes === photoWipes && t.drop > photoCommitted;
}

/** The photo's store writes run one after another, so a put that lands
 *  after a wipe or a newer photo takes itself back out instead of
 *  overwriting what won. */
let photoWrites: Promise<unknown> = Promise.resolve();
function photoWrite<T>(job: () => Promise<T>): Promise<T> {
  const run = photoWrites.then(job, job);
  photoWrites = run.then(() => undefined, () => undefined);
  return run;
}

/** Whether a photo backdrop is installed: the add-on record is the
 *  fact, and its bytes, art and choice follow it. */
function photoInstalled(): boolean {
  return installedAddons.some((a) => a.url === PHOTO_STORE_KEY);
}

/** Whether "Use the Old Backdrop" has something to go back to. The
 *  undo belongs to the photo on display, so it lapses the moment
 *  another backdrop takes the photo's place or the photo leaves. */
function photoUndoReady(): boolean {
  return oldBackdrop !== null && backdropSrc === PHOTO_STORE_KEY &&
    photoInstalled();
}

/** Serialize an IndexedImage for storage. */
function serializePhoto(img: IndexedImage): SerializedPhoto {
  return { w: img.w, h: img.h, palette: img.palette,
           idx: Array.from(img.idx) };
}

/** Stored bytes back into a picture, or null when they are not a photo
 *  this build can read. */
function deserializePhoto(raw: Uint8Array): IndexedImage | null {
  try {
    const data = JSON.parse(new TextDecoder().decode(raw)) as SerializedPhoto;
    const byte = (v: number) => Number.isInteger(v) && v >= 0 && v <= 255;
    if (data.w !== TANK.width || data.h !== TANK.height ||
        !Array.isArray(data.palette) || data.palette.length !== 256 ||
        !data.palette.every(c => Array.isArray(c) && c.length === 3 && c.every(byte)) ||
        !Array.isArray(data.idx) || data.idx.length !== data.w * data.h ||
        !data.idx.every(byte)) return null;
    return { w: data.w, h: data.h, palette: data.palette,
             idx: Uint8Array.from(data.idx) };
  } catch { return null; }
}

/** What a photo drop came to: whether it went in, and the one
 *  sentence the owner reads. */
interface PhotoOutcome {
  added: boolean;
  /** The dropped file's name. */
  name: string;
  note: string;
  /** Whether the picture is an animated GIF, which decodes to its
   *  first frame. */
  gif?: boolean;
}

/** The sentence for a drop the tank moved past while it was read. */
function photoStale(name: string): PhotoOutcome {
  return { added: false, name,
    note: `Finsical didn't add ${name}: the tank changed while the ` +
      "picture was read." };
}

/** Put `indexed` in as the photo backdrop under `name`, replacing an
 *  earlier photo. The bytes go in first: nothing the owner can see
 *  changes until they are stored, so a full store leaves the tank as
 *  it was, an earlier photo included. `ticket` was taken when the
 *  drop began. */
async function installPhoto(name: string, indexed: IndexedImage,
                            ticket: PhotoTicket): Promise<PhotoOutcome> {
  const bytes = new TextEncoder().encode(
    JSON.stringify(serializePhoto(indexed)));
  return photoWrite(async () => {
    if (!photoCurrent(ticket)) return photoStale(name);
    const record = installedAddons.find((a) => a.url === PHOTO_STORE_KEY);
    const prevName = record?.inner;
    const prevCv = backdropCv, prevSrc = backdropSrc;
    // The previous photo's bytes are the only copy of it: read them
    // before this one overwrites them, or an undo could not bring it
    // back.
    const prevWasPhoto = prevSrc === PHOTO_STORE_KEY && !!record;
    const prevBytes = prevWasPhoto
      ? await packGet(PHOTO_STORE_KEY).catch(() => null) : null;
    if (!photoCurrent(ticket)) return photoStale(name);
    const stored = await packPut(PHOTO_STORE_KEY, bytes)
      .catch((e) => {
        console.warn("photo backdrop storage failed:", e);
        return null;
      });
    if (stored == null)
      return { added: false, name,
        note: `Finsical couldn't save ${name} as the backdrop, so ` +
          "nothing was added; remove some add-ons to make room and " +
          "drop it again." };
    if (!photoCurrent(ticket)) {
      // The photo was taken away while the bytes were written: take
      // them back out.
      if (canReplace()) await packDelete(PHOTO_STORE_KEY);
      return photoStale(name);
    }
    photoCommitted = ticket.drop;
    pickBackdrop([indexed], PHOTO_STORE_KEY, true);
    thumbMemo.delete(`a:${PHOTO_STORE_KEY}`);
    if (record) record.inner = name;
    else installedAddons.push(
      { section: "backgrounds", inner: name, url: PHOTO_STORE_KEY });
    chooseScenery("backdrop", PHOTO_STORE_KEY);
    // An undo back to a photo whose bytes could not be read would
    // leave the tank showing a picture the store does not have.
    oldBackdrop = prevWasPhoto && !prevBytes ? null
      : { cv: prevCv, src: prevSrc,
          ...(prevBytes ? { photoBytes: prevBytes } : {}),
          ...(prevBytes && prevName !== undefined
            ? { photoName: prevName } : {}) };
    saveTank();
    requestPaint();
    return { added: true, name, note: `Added ${name} as the backdrop.` };
  });
}

/** Take the photo out: bytes, art, record, choice and undo together.
 *  The backdrop falls back to the most recent remaining pack, as
 *  removing any scenery add-on does. */
function uninstallPhoto(opts: { persist?: boolean } = {}): void {
  photoWipes++;
  oldBackdrop = null;
  for (let i = installedAddons.length - 1; i >= 0; i--)
    if (installedAddons[i]!.url === PHOTO_STORE_KEY)
      installedAddons.splice(i, 1);
  backdropByPack.delete(PHOTO_STORE_KEY);
  if (backdropSrc === PHOTO_STORE_KEY) {
    const prev = [...backdropByPack.keys()].pop();
    backdropCv = prev !== undefined ? backdropByPack.get(prev)! : null;
    backdropSrc = prev ?? "";
  }
  if (sceneryChoice.backdrop === PHOTO_STORE_KEY)
    chooseScenery("backdrop", backdropSrc);
  void photoWrite(async () => {
    if (canReplace()) await packDelete(PHOTO_STORE_KEY);
  }).catch((e) => console.warn("photo backdrop delete failed:", e));
  thumbMemo.delete(`a:${PHOTO_STORE_KEY}`);
  pendingThumbs.delete(`a:${PHOTO_STORE_KEY}`);
  sweepThumbs();
  if (opts.persist !== false) saveTank();
  requestPaint();
}

/** Decode a dropped photo file and set it as the backdrop. Returns
 *  what the drop came to, in one sentence. */
async function handlePhotoDrop(name: string, file: File):
    Promise<PhotoOutcome> {
  const ticket: PhotoTicket = { drop: ++photoDrops, wipes: photoWipes };
  // Size gate before decoding: a huge file must not reach the decoder.
  if (file.size > PHOTO_MAX_BYTES)
    return { added: false, name,
      note: `Finsical can't use ${name}: the file is over 30 MB. ` +
        "Drop a PNG, JPEG or GIF." };
  // Pixel gate from the header, before createImageBitmap unpacks the
  // whole image. The whole file is read (capped at 30 MB above), so a
  // JPEG whose frame header sits behind large segments is measured
  // instead of decoded blind, and a header that cannot be read is
  // refused here rather than handed to the decoder.
  let dims: { w: number; h: number } | null = null;
  try {
    dims = photoDimensions(new Uint8Array(await file.arrayBuffer()));
  } catch { dims = null; }
  if (!dims)
    return { added: false, name,
      note: `Finsical can't read ${name}: the picture is broken. ` +
        "Drop a PNG, JPEG or GIF." };
  if (dims.w * dims.h > PHOTO_MAX_PIXELS)
    return { added: false, name,
      note: `Finsical can't use ${name}: the picture is over 40 ` +
        "megapixels." };

  let bitmap: ImageBitmap;
  try {
    // imageOrientation: "from-image" applies EXIF rotation automatically.
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return { added: false, name,
      note: `Finsical can't read ${name}: the picture is broken. ` +
        "Drop a PNG, JPEG or GIF." };
  }

  // Safety net: the header may lie about its dimensions.
  const { width: bw, height: bh } = bitmap;
  if (bw * bh > PHOTO_MAX_PIXELS) {
    bitmap.close();
    return { added: false, name,
      note: `Finsical can't use ${name}: the picture is over 40 ` +
        "megapixels." };
  }

  // Scale to the tank frame via canvas (smooth), then cover-crop and
  // dither via the pure functions in web/photo.ts.
  const targetW = TANK.width;
  const targetH = TANK.height;
  const canvas = document.createElement("canvas");
  canvas.width = targetW; canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  if (!ctx) { bitmap.close(); return { added: false, name,
    note: `Finsical can't process ${name}.` }; }

  // Fill with the tank's deep-water blue before drawing, so
  // transparent pixels blend into a colour that suits a tank rather
  // than rendering as solid black. This is the same blue the default
  // gradient backdrop starts from at the top of the tank.
  ctx.fillStyle = "#1a3a5c";
  ctx.fillRect(0, 0, targetW, targetH);

  // Draw scaled to cover the target, then extract pixels.
  const scale = Math.max(targetW / bw, targetH / bh);
  const dw = Math.round(bw * scale), dh = Math.round(bh * scale);
  ctx.drawImage(bitmap, Math.round((targetW - dw) / 2),
                Math.round((targetH - dh) / 2), dw, dh);
  bitmap.close();

  const imageData = ctx.getImageData(0, 0, targetW, targetH);
  const indexed = photoToIndexed(new Uint8Array(imageData.data.buffer),
    targetW, targetH, { linearLight: true });

  const outcome = await installPhoto(name, indexed, ticket);
  const isGif = /\.gif$/i.test(name) || file.type === "image/gif";
  return isGif ? { ...outcome, gif: true } : outcome;
}

/** Put a stored photo's art back at launch, and repair what the save
 *  and the store disagree about: a record without bytes is a row with
 *  no picture, bytes without a record are an orphan, and a choice
 *  naming a photo nobody has is dead. All three are cleared here, so
 *  the tank never lists or remembers a photo it cannot show. A store
 *  that does not answer proves none of that: the photo stays listed
 *  and the next launch tries again. */
async function restorePhotoBackdrop(): Promise<void> {
  const record = installedAddons.find((a) => a.url === PHOTO_STORE_KEY);
  const wipes = photoWipes, committed = photoCommitted;
  const changed = () => wipes !== photoWipes || committed !== photoCommitted;
  const raw = await packGet(PHOTO_STORE_KEY).catch(() => null);
  if (changed()) return;
  const indexed = raw ? deserializePhoto(raw) : null;
  if (record && indexed) {
    try {
      pickBackdrop([indexed], PHOTO_STORE_KEY, false);
      console.info("photo backdrop restored");
      return;
    } catch (e) {
      console.warn("photo backdrop restore failed:", e);
    }
  }
  // Only the owning window may settle what a save and the store
  // disagree about; a view-only window's save can be out of date.
  if (!canReplace()) return;
  if (!raw && await packHas(PHOTO_STORE_KEY).catch(() => null) !== false) {
    if (record) console.warn("photo backdrop: the store did not answer");
    return;
  }
  if (changed() || !canReplace()) return;
  let repaired = false;
  for (let i = installedAddons.length - 1; i >= 0; i--)
    if (installedAddons[i]!.url === PHOTO_STORE_KEY) {
      installedAddons.splice(i, 1);
      repaired = true;
    }
  if (sceneryChoice.backdrop === PHOTO_STORE_KEY) {
    delete sceneryChoice.backdrop;
    repaired = true;
  }
  if (raw)
    void photoWrite(async () => {
      if (canReplace() && !changed()) await packDelete(PHOTO_STORE_KEY);
    }).catch((e) => console.warn("photo backdrop cleanup failed:", e));
  if (repaired) {
    console.warn("photo backdrop: the save and the store disagreed; " +
      "cleared the photo's record and choice");
    saveTank();
  }
}

/** "Use the Old Backdrop": put back the backdrop that showed before
 *  the last photo drop, once. Only while that photo is still on
 *  display; otherwise there is nothing to go back from. Returns
 *  whether the old backdrop came back. */
async function undoPhotoBackdrop(): Promise<boolean> {
  if (!canReplace()) return false;
  const prev = oldBackdrop;
  oldBackdrop = null;
  if (!prev || backdropSrc !== PHOTO_STORE_KEY || !photoInstalled())
    return false;
  photoWipes++; // a drop still being read belongs to what is undone
  if (!prev.photoBytes) {
    // The previous backdrop was not a photo: the undone photo leaves
    // the tank as a whole.
    backdropCv = prev.cv;
    backdropSrc = prev.src;
    uninstallPhoto();
    return true;
  }
  // The previous backdrop was a photo. As at a drop, its bytes go in
  // first: when they can't be stored, the newer photo stays, in the
  // tank and in the store, and the undo stays on offer.
  const bytes = prev.photoBytes;
  const wipes = photoWipes;
  return photoWrite(async () => {
    if (!canReplace() || photoWipes !== wipes) return false; // taken away meanwhile
    const stored = await packPut(PHOTO_STORE_KEY, bytes)
      .catch((e) => {
        console.warn("photo undo store failed:", e);
        return null;
      });
    // Whatever took the photo away has queued its delete behind this.
    if (!canReplace() || photoWipes !== wipes) return false;
    const record = installedAddons.find((a) => a.url === PHOTO_STORE_KEY);
    if (stored == null) {
      oldBackdrop = prev;
      dropSay(`Finsical couldn't save ${prev.photoName ?? "the old photo"} ` +
        `as the backdrop, so ${record?.inner ?? "the new one"} stays; ` +
        "remove some add-ons to make room and try again.");
      return false;
    }
    // Its name and its place in the art map come back with the bytes,
    // or a later Remove would fall back to art the store no longer
    // holds.
    backdropByPack.delete(PHOTO_STORE_KEY);
    backdropByPack.set(PHOTO_STORE_KEY, prev.cv!);
    thumbMemo.delete(`a:${PHOTO_STORE_KEY}`);
    if (record && prev.photoName) record.inner = prev.photoName;
    if (backdropSrc === PHOTO_STORE_KEY) {
      backdropCv = prev.cv;
      chooseScenery("backdrop", PHOTO_STORE_KEY);
    }
    saveTank();
    requestPaint();
    return true;
  });
}

function pickGravel(images: Iterable<IndexedImage>, src: string,
                    live: boolean): void {
  // .grv packs also carry a ~square texture-fill tile — strip-only, never a backdrop
  let gravel: IndexedImage | null = null;
  for (const img of images) {
    if (isGravelImage(img, TANK.width) &&
        (!gravel || img.w > gravel.w)) gravel = img;
  }
  if (gravel) fitThenReplace(gravelByPack, src, gravel, fitGravel);
  if (gravel && showsOnLoad("gravel", src, live)) {
    gravelCv = gravelByPack.get(src)!; gravelSrc = src;
  }
}
/** Record what now shows as the user's choice ("" clears it). */
function chooseScenery(kind: SceneryKind, src: string): void {
  if (src) sceneryChoice[kind] = src;
  else delete sceneryChoice[kind];
}
/** Put the chosen scenery back on display wherever its pack has
 * loaded: after the launch restore chain, and after a retry lands a
 * pack. While a choice's pack isn't loaded, the newest pack's art
 * shows, as install order would have put it up: the restore holds the
 * other packs' art back only while the choice may still land. */
function applySceneryChoice(): void {
  const bd = sceneryChoice.backdrop, gr = sceneryChoice.gravel;
  const bdSrc = bd !== undefined && backdropByPack.has(bd) ? bd
    : [...backdropByPack.keys()].pop();
  if (bdSrc !== undefined) {
    backdropCv = backdropByPack.get(bdSrc)!;
    backdropSrc = bdSrc;
  }
  const grSrc = gr !== undefined && gravelByPack.has(gr) ? gr
    : [...gravelByPack.keys()].pop();
  if (grSrc !== undefined) {
    gravelCv = gravelByPack.get(grSrc)!;
    gravelSrc = grSrc;
  }
  requestPaint();
}
// Decorations (plants/accessories) sit on the gravel at the fish's art
// scale, each at a depth the fish sort among and at its own centre x:
// where the save left it, else the widest free stretch of floor, so
// adding one never moves the others. Tank > Arrange Decorations drags
// them sideways. Animated packs loop their frames on the sim clock,
// each item from its own phase.
interface Decor {
  frames: HTMLCanvasElement[]; phase: number; sway: number;
  pack: string; plant: boolean; depth: number;
  /** Centre x on the floor, tank px, kept inside the glass. */
  x: number;
  /** Whether x is the piece's own: saved, picked on a live add, or
   * dragged. A restored copy its save has no place for (a save from
   * before places, or a bad entry) keeps the old even spread until
   * then, so an existing tank looks as it did. */
  placed: boolean;
}
const decors: Decor[] = [];
/** Place a copy of `src`'s art. `restore` carries its record's saved
 * positions (untrusted, read per copy) when a launch puts it back;
 * without it, the copy is a live add and takes the widest free gap. */
function addDecor(images: Iterable<IndexedImage>, src: string,
                  plant: boolean,
                  restore?: { places: unknown }): void {
  const frames = decorCanvases(images, TANK.height);
  if (!frames) return;
  addDecorArt(frames, src, plant, null,
              restore ? { places: restore.places, fallback: "spread" }
                      : { fallback: "gap" });
}
/** Where a new piece goes. A saved place wins (`places`, a record's
 * untrusted positions, read per copy); without one, `fallback`: the
 * centre x its tank file gives it, the widest free gap (a live add),
 * or the old even spread (a restore from before places were kept). */
interface DecorSpot {
  places?: unknown;
  fallback: number | "gap" | "spread";
}
/** Put a piece of `src`'s with ready art in the tank. `depth` is its
 * tank file's, or null to seed one by the art's height. */
function addDecorArt(frames: HTMLCanvasElement[], src: string,
                     plant: boolean, depth: number | null,
                     spot: DecorSpot): void {
  // Also the copy's index into its record's saved places: a restore
  // replays the copies in the order the save wrote them.
  const copy = decors.filter((d) => d.pack === src).length;
  // phase is an integer frame index — useless for sway, where a whole
  // cycle of phase looks identical on every plant. sway keeps the
  // fraction so each copy drifts on its own rhythm.
  // Standalone packs carry no depth: seed one by the art's height, on
  // its own hash so depth doesn't follow the sway phase.
  depth ??= decorDepth(frames[0]!.height, TANK.height,
                       decorPhaseFrac(`${src}#depth`, copy));
  const w = frames[0]!.width;
  const saved = savedPlace(spot.places, copy, TANK.width);
  const { fallback } = spot;
  const placed = saved !== null || fallback !== "spread";
  const x = clampCenter(
    saved ?? (typeof fallback === "number" ? fallback
      : widestGapCenter(decors.map(footprint), w, TANK.width)),
    w, TANK.width);
  decors.push({ frames, phase: decorPhase(src, copy, frames.length),
                sway: decorPhaseFrac(src, copy), pack: src, plant, depth,
                x, placed });
  // The old layout re-spaced every piece on each add; unplaced pieces
  // still do, so a whole tank from an old save ends up as it was.
  if (!placed)
    decors.forEach((d, i) => {
      if (!d.placed)
        d.x = spreadCenter(i, decors.length, d.frames[0]!.width, TANK.width);
    });
  syncCover();
}
/** A tank file's plants and accessories, where it lays them out, as
 * pieces of the tank add-on `src`: they arrange, save and leave with
 * it like any decor. Once per tank: Add Again or a second drop keeps
 * the pieces already in, wherever they were moved to. A restore's
 * saved places win over the file's for pieces the user moved. */
function handleLayout(layout: TankLayout, src: string, live: boolean,
                      places?: unknown): void {
  if (decors.some((d) => d.pack === src)) return;
  const fit = tankFit(layout, TANK);
  if (!(fit.s > 0)) return;
  for (const item of layout.items) {
    const p = placeItem(item, fit, TANK);
    let frames: HTMLCanvasElement[] | null = null;
    // One piece that won't draw skips itself, never the rest: a throw
    // here would leave the tank half laid out under an install that
    // reports failure.
    try { frames = sizedDecorCanvases(item.frames, p.w, p.h); }
    catch (e) { console.warn(`${src}: skipping a piece that won't draw:`, e); }
    if (!frames) continue;
    addDecorArt(frames, src, item.kind === "plant", item.depth,
                { places: live ? undefined : places, fallback: p.cx });
  }
}
const footprint = (d: Decor): Footprint =>
  ({ x: d.x, w: d.frames[0]!.width });
/** Where `d` draws a `w`-wide frame: centred on its x, pulled inside
 * the glass. The renderer, the sim's cover and the press hit test all
 * read it, so they can't drift apart. */
const decorX = (d: Decor, w: number): number =>
  decorLeft(d.x, w, TANK.width);
/** `d`'s cover in the sim: its span, top and depth. */
function coverOf(d: Decor): Cover {
  const f = d.frames[0]!;
  const x0 = decorX(d, f.width);
  return { x0, x1: x0 + f.width,
           top: TANK.height - DECOR_FLOOR - f.height, depth: d.depth };
}
/** Sync decor geometry and plant area; the Sim owns its chemistry units. */
function syncCover(): void {
  sim.cover = decors.map(coverOf);
  sim.plantArea = plantAreaOf(decors.map((d) => {
    const f = d.frames[0]!;
    return { plant: d.plant, width: f.width, height: f.height };
  }));
}
/** Pixels above the tank floor where decor sits — the y-axis half of
 * every piece's placement, shared by the renderer and the plant-bubble
 * emitter so the two can't drift apart. */
const DECOR_FLOOR = 6;
/** One storage alert per drop event — a multi-file drop shouldn't
 * stack them, but a later failing drop deserves its own warning. */
let storageWarnedAt = -1;
function sheetOf(f: Fish): SpriteSheet | null {
  if (!fishSheets.length) return null;
  if (f.sheetIdx !== undefined && f.sheetIdx >= 0 &&
      f.sheetIdx < fishSheets.length)
    return fishSheets[f.sheetIdx]!;
  // An unbound fish resolves only through identity — its pack URL,
  // then its species name. Anything else draws the stand-in: adopting
  // another species' art by position made every fish a liar, and let
  // stand-ins and cache-miss restores masquerade as whatever pack
  // happened to be installed.
  if (f.pack !== undefined) {
    const idx = f.entry !== undefined
      ? sheetByEntry.get(entryKey(f.pack, f.entry))
      : sheetByPack.get(f.pack);
    return idx !== undefined ? fishSheets[idx] ?? null : null;
  }
  if (f.species) {
    const idx = sheetBySpecies.get(f.species);
    return idx !== undefined ? fishSheets[idx] ?? null : null;
  }
  return null;
}
// archive.org add-on import: Tank > Import Add-ons… (⌘I) opens the
// browser of fish/gravel packs hosted as inner zip entries (web/import.ts).
// In the app that browser lives in the Import Add-ons window
// (web/addons.ts) and its installs arrive over the bus; the in-page
// window below stays as the fallback for plain-browser and touch use.
// Species name → fishSheets slot, rebuilt as packs load. Saved fish
// bind to sheets by position, which drifts if a pack fails to restore
// or a drag-dropped pack isn't restorable — remap by species instead.
const sheetBySpecies = new Map<string, number>();
// Add-on URL → sheet slot: the precise binding when two packs share a
// species name (basenames collide across collections). A multi-entry
// add-on maps its URL to the last registered entry's slot here — the
// per-entry binding below is the exact one.
const sheetByPack = new Map<string, number>();
// Add-on URL + zip entry name → sheet slot: a zip holding several fish
// packs registers one slot per entry, so each fish rebinds to its own
// blob after relaunch instead of collapsing onto the last entry.
const sheetByEntry = new Map<string, number>();
// Reverse of sheetByPack — which pack owns a slot, for migrating
// species-bound fish onto the URL binding of the sheet they render.
const packBySheet = new Map<number, string>();
// URLs installed whole — their slots hold every entry's art, the only
// pack-level slots an entry-scoped re-add may reuse.
const wholePackUrls = new Set<string>();
/** Registers a dropped folder's sheet under its stored URL. Its fish are
 * saved with that URL and every rebind looks there: the launch, and any
 * restore retry later in the session. Without it they would lose their
 * art and swim as stand-ins. */
function bindFolderSheet(idx: number, name: string, url: string): void {
  if (idx < 0) return;
  sheetBySpecies.set(name, idx);
  sheetByPack.set(url, idx);
  packBySheet.set(idx, url);
  wholePackUrls.add(url);
  requestPaint(); // fish already in the tank can rebind to this art
  if (pendingThumbs.size) serveThumbs([...pendingThumbs]);
}
/** One pack's sheets arriving. `name` is the add-on's listing name,
 * `entry` the pack's name in it and `parts` how many sheet packs the
 * add-on holds: a fish is named after its own pack when there are
 * several (web/tankmodel.ts). */
function handleSheets(sheets: Map<string, SpriteSheet>, name: string,
                      url: string, section: string, live: boolean,
                      care?: SpeciesCare | null, entry?: string,
                      parts = 1): void {
  // Only fish sections register sheets — a tank/scenery pack's sprite
  // streams mustn't join the fish pool or fish could bind to art
  // nobody chose.
  if (section !== "fish") return;
  if (care) careByPack.set(url, care);
  // A restore retry or an Add Again re-registers the same art — reuse
  // the pack's existing slot instead of leaking a fishSheets entry
  // (slots are kept forever to preserve sheetIdx bindings). An entry
  // may also reuse the URL's whole-pack slot, which holds every
  // entry's art — but never another entry's slot, and a whole-pack
  // install must not collapse onto an entry's partial art either.
  const wholeSlot = wholePackUrls.has(url) ? sheetByPack.get(url)
                                           : undefined;
  const known = (entry !== undefined
                   ? sheetByEntry.get(entryKey(url, entry))
                   : undefined) ?? wholeSlot;
  const idx = known ?? usePack({ sheets });
  if (idx < 0) {
    // A sheet that can't draw is not an install — usePack refused it.
    console.info(`archive.org: ${section} ${name} has no usable art`);
    return;
  }
  sheetBySpecies.set(name, idx);
  if (entry !== undefined) sheetByEntry.set(entryKey(url, entry), idx);
  // A reinstall can rebind the url to a new slot — drop the old
  // reverse entry so each slot names at most one pack. Once a
  // whole-pack slot exists it owns the URL binding: an entry retry
  // must not repoint it at partial art. packBySheet may then hold
  // several slots for the URL — every slot rendering the pack's art
  // should map back to it so species-bound fish can migrate.
  if (entry === undefined || !wholePackUrls.has(url)) {
    const prior = sheetByPack.get(url);
    if (prior !== undefined && prior !== idx) packBySheet.delete(prior);
    sheetByPack.set(url, idx);
  }
  packBySheet.set(idx, url);
  if (entry === undefined) wholePackUrls.add(url);
  // A live fish-pack install adds a real fish; restores replay sheets
  // only — the saved roster already carries those fish.
  // sheetBySpecies stays keyed by the listing name above: the oldest
  // saves name their fish only by the add-on.
  const species = entry !== undefined ? partName(name, entry, parts)
                                      : name;
  if (live) {
    const f = spawnFish(idx, species, url, "enforce", entry);
    if (f) audio.splash(panFor(f.x, TANK.width));
  }
  console.info(`archive.org: imported ${section} ${species}`);
  requestPaint(); // restores can rebind existing fish to new art
  if (pendingThumbs.size) serveThumbs([...pendingThumbs]);
}

/** Rebind each saved fish's sheetIdx to where its species' pack actually
 * landed this session. Fish whose pack or species has no sheet lose
 * their binding entirely — a stale in-range index renders the wrong
 * species, and the stand-in is the honest answer until a restore retry
 * lands the real pack. */
function remapSheetIdx(): void {
  // Fish saved before entries were recorded would all bind to a
  // multi-pack add-on's last entry below; hand them one each first.
  const legacy = legacyEntries(sim.fish, sheetByEntry);
  for (const f of sim.fish) {
    const entry = legacy.get(f.id);
    if (entry === undefined) continue;
    f.entry = entry;
    // They were named after the add-on; name each after its pack.
    if (f.species === installedAddons.find((a) => a.url === f.pack)?.inner)
      f.species = entryStem(entry);
  }
  for (const f of sim.fish) {
    // Fish spawned by an add-on rebind by pack URL; older saves carry
    // only a species name — fall back to it (collisions just share art).
    const idx = f.pack !== undefined
      ? (f.entry !== undefined
         ? sheetByEntry.get(entryKey(f.pack, f.entry))
         : sheetByPack.get(f.pack))
      : f.species ? sheetBySpecies.get(f.species) : undefined;
    if (idx !== undefined) {
      f.sheetIdx = idx;
      // Migrate species-bound fish onto the URL binding of the pack
      // whose sheet they actually render — precise when two packs
      // share a species name, and it lets the panel dedupe by URL.
      if (f.pack === undefined) {
        const u = packBySheet.get(idx);
        if (u !== undefined) f.pack = u;
      }
      // Backfill entry for any fish whose sheet slot is known —
      // including ones that already had `pack` recorded — or the next
      // relaunch still collapses them onto the add-on's last entry.
      if (f.pack !== undefined && f.entry === undefined) {
        const entry = entryOfSlot(sheetByEntry, f.pack, idx);
        if (entry !== undefined) f.entry = entry;
      }
    } else {
      delete f.sheetIdx;
    }
    bindExtents(f);
  }
}

/** v=1 saves predate install-time spawning: their addons list can hold
 * fish packs the roster never gained ("added many, still four fish").
 * Spawn one fish per installed fish pack whose species is missing —
 * "Add again" duplicates stay whatever the roster recorded. v=2
 * rosters are authoritative: a fish the user removed stays removed. */
function reconcileFish(): void {
  if (saved?.v !== 1) return;
  let pending = false;
  for (const it of installedAddons) {
    if (it.section !== "fish") continue;
    // A fish counts as this add-on's when bound by pack URL (new saves)
    // or carrying its species name — but only pre-pack roster entries
    // use species, or a same-named pack's fish would satisfy this pack.
    if (sim.fish.some((f) => f.pack === it.url ||
        (f.pack === undefined && f.species === it.inner)))
      continue;
    const idx = sheetByPack.get(it.url) ?? sheetBySpecies.get(it.inner);
    if (idx === undefined) { pending = true; continue; } // restore failed — retry next launch
    // These packs were installed before fish spawned on install (and
    // before the cap), so healing them isn't a new fish: bypass it.
    spawnFish(idx, it.inner, it.url, "bypass");
  }
  // spawnFish's own saves went out as v=1 — stamp the reconciled roster.
  rosterComplete = !pending;
  if (rosterComplete) saveTank();
}

// A failed restore is usually a transient fetch — retry a couple of
// times in the background so one flaky launch doesn't leave art-less
// fish (or missing scenery) for the whole session. Only runs remap/
// reconcile again when at least one pack actually landed.
const RESTORE_RETRY_DELAYS = [15_000, 60_000];
/** Restores and their retries skip an add-on removed since they were
 * queued (Remove, Empty Tank) instead of bringing it back. */
const stillListed = (it: Importable): boolean => isListed(installedAddons, it);
// Each exhausted offline round would arm its own "online" listener —
// dedupe so one reconnect launches one retry round, not N concurrent
// chains racing the same sequential restore path.
let onlineRetryArmed = false;
function retryRestores(failed: Importable[], attempt = 0): void {
  if (!failed.length) return;
  if (attempt >= RESTORE_RETRY_DELAYS.length) {
    // Timers ran out — if we're simply offline, connectivity returning
    // earns one fresh round of retries instead of a reload.
    if (!navigator.onLine && !onlineRetryArmed) {
      onlineRetryArmed = true;
      window.addEventListener("online", () => {
        onlineRetryArmed = false;
        retryRestores(restoreFailed, 0);
      }, { once: true });
    }
    return;
  }
  setTimeout(() => {
    const wanted = failed.filter(stillListed);
    void importPanel.restore(wanted, stillListed).then((still) => {
      restoreFailed = still;
      if (still.length < wanted.length) {
        applySceneryChoice(); // a landed pack must not override it
        remapSheetIdx(); reconcileFish(); postState();
      }
      retryRestores(still, attempt + 1);
    }).catch((e) =>
      console.warn("add-on restore retry failed:", e));
  }, RESTORE_RETRY_DELAYS[attempt]);
}
function handleImages(images: Iterable<IndexedImage>, src: string,
                      section: string, live: boolean,
                      count = 1, places?: unknown): void {
  // fish packs carry portraits too — only scenery sections touch the tank
  if (section === "gravel") pickGravel(images, src, live);
  else if (section === "plants" || section === "accessories") {
    // A restore replays the persisted copy count; `images` may be a
    // single-use Map iterator, so materialize before looping. Live
    // clicks arrive as count=1 — cap them by the pack's current copy
    // count too, or a tank could grow past what the save can restore.
    const imgs = [...images];
    const n = clampDecorCopies(count);
    const room = live ? decorCopyRoom(decors, src) : n;
    for (let i = 0; i < Math.min(n, room); i++)
      addDecor(imgs, src, section === "plants",
               live ? undefined : { places });
  }
  else if (section === "backgrounds" || section === "tanks")
    pickBackdrop(images, src, live);
  else return;
  if (live) audio.sceneryIn();
  // A live install shows its art and so becomes the choice; a restore
  // only puts art back and leaves the choice alone.
  if (live && backdropSrc === src) chooseScenery("backdrop", src);
  if (live && gravelSrc === src) chooseScenery("gravel", src);
  console.info(`archive.org: imported scenery ${src}`);
  requestPaint();
  if (pendingThumbs.size) serveThumbs([...pendingThumbs]);
}
// `soundNames` are the bank records this install contributed — stored
// on the add-on so uninstall can drop exactly its own sounds.
function recordInstall(it: Importable, soundNames: string[] = []): void {
  recordAddon(installedAddons, it, soundNames, "install");
  saveTank();
}
/** A launch restore only refreshes a record that is still there. */
function refreshInstall(it: Importable, soundNames: string[]): void {
  if (recordAddon(installedAddons, it, soundNames, "refresh")) saveTank();
}

/** Imported sound records (audio file or 'snd ' fork) enter the live
 * bank and persist — both install paths (local panel, remote relay)
 * funnel here so behavior can't diverge. Live installs also play the
 * first record once as feedback; restores stay silent. */
async function handleSounds(
    recs: { name: string; wav: Uint8Array }[],
    live = true): Promise<void> {
  if (!recs.length) return;
  qualifySoundNames(recs); // same-stem files in one batch mustn't alias
  // addWavs already skips undecodable records individually; the catch
  // keeps a wholesale failure (e.g. AudioContext unavailable) from
  // blocking persistence.
  await audio.addWavs(recs)
    .catch((e) => console.warn("sound decode skipped:", e));
  // Persist best-effort — a quota failure logs, never breaks import.
  if (claim.owned)
    void sndsMerge(recs).catch((e) =>
      console.warn("snd persist failed:", e));
  // The Add-to-Tank click and the file drop are gestures; a context
  // still locked at decode time must resume before the feedback plays.
  if (live) { audio.unlock(); audio.playImported(recs[0]!.name); }
  audio.startAmbient();
}

const importPanel = mountImportPanel({
  onSheets: handleSheets,
  onImages: handleImages,
  onLayout: handleLayout,
  onSounds: (recs, live) => {
    void handleSounds(recs, live)
      .catch((e) => console.warn("sound import failed:", e));
  },
  onInstall: recordInstall,
  onRestore: (it, names) => {
    refreshInstall(it, names);
    // A boot in progress marches each restored add-on in as an icon.
    if (bootT0 !== null) { paradeIcons.push(paradeIcon(it.section)); }
  },
  refuse: (it, fish) =>
    !claim.owned ? "This copy of the tank is view only."
      : fishRefusal(it.section, fish) ?? decorRefusal(decors, it),
  preview: previewOf,
}, {
  // The Import panel's "Choose files…" button: picked files run through
  // the tank's own drop path (importDroppedFiles with no folder
  // entries), so they get the same limits and messages as a drop.
  pickFiles: (files) => {
    if (!dropAllowed()) return;
    audio.unlock();
    void importDroppedFiles([], files, performance.now()).catch((e) => {
      console.warn("pick failed:", e);
      dropSay("Couldn't finish — the file may be damaged or unsupported.");
    });
  },
});

// ---- panel-window bus ------------------------------------------------------
// The add-on browser (and later the tank overview) can live in a second
// native window. It sends intents here; replies and state pushes go back
// over the same bus.
// Transparent page background only inside the native shell — a dev
// browser keeps the dark backdrop.
if (inNativeShell()) document.documentElement.classList.add("native");

// Random per page-load — lets clients detect a tank restart (their
// in-flight wants died with the old page) and re-ask once.
const boot = Math.random().toString(36).slice(2);
const bus = openBus(onBusMessage);

/** The tank's water and equipment for Tank Stats: readings per litre,
 * as the original's water window showed them. */
function aquariumState(): Record<string, unknown> {
  const a = sim.aquarium, w = a.water, L = w.litres;
  return {
    litres: L, temp: w.temp, pH: w.pH, gH: w.gH,
    o2: w.o2 / L, co2: w.co2 / L, nitrate: w.nitrate / L,
    ammonia: w.ammonia / L, chlorine: w.chlorine / L, organics: a.organics(),
    oxygenSat: 1 - a.oxygenDeficit(),
    heaterTarget: a.heater.target, heaterMin: a.heater.min,
    heaterMax: a.heater.max, filterDirt: a.filter.dirt,
    doses: a.doses.map((d) => ({ id: d.medicine, ml: d.ml })),
    speed: a.speed, days: a.minutes / 1440,
    change: waterChangeCfg,
    // The stats window's nitrate and ammonia hints follow the most
    // sensitive living fish.
    ...tightestLimits(sim.fish.filter((f) => !f.life?.dead)
      .map((f) => sim.careOf(f))),
  };
}

/** Mutation pushes merge inside this window — a burst of edits costs
 * one serialization and broadcast instead of one per call site. */
const STATE_MIN_MS = 250;
/** Client windows poll with hello every ~2s; each visible window's
 * hello used to trigger a full state push to every window (~1.5/s with
 * three windows). Answering at this cadence instead keeps a client's
 * worst-case wait under a second while merging coincident hellos. */
const HELLO_MIN_MS = 750;
let stateTimer = 0, stateDue = 0, lastStatePost = 0;

/** Push tank state to client windows, coalesced: calls inside minWait
 * of the last push fold into one trailing push carrying the latest
 * state. A queued push reschedules earlier when a caller asks for a
 * shorter wait, never later. */
function postState(minWait = STATE_MIN_MS): void {
  // A spectator stays silent — the owning tab answers the panels.
  if (!claim.owned) return;
  const now = Date.now();
  const due = Math.max(now, lastStatePost + minWait);
  if (stateTimer && due >= stateDue) return;
  if (!stateTimer && due <= now) { lastStatePost = now; sendState(); return; }
  if (stateTimer) clearTimeout(stateTimer);
  stateDue = due;
  stateTimer = setTimeout(() => {
    stateTimer = 0;
    lastStatePost = Date.now();
    sendState();
  }, due - now);
}

function sendState(): void {
  // Water readings per litre, for the fish's out-of-band report below.
  const readings = waterReadings(sim.aquarium.water);
  bus.post({
    op: "state",
    boot,
    paused,
    autoFeed,
    names: namesOn,
    arrange: arranging,
    hasOldBackdrop: photoUndoReady(),
    // Both native shells cache their silhouette by id. Give Zen a
    // rectangular mask with the same window dimensions, and keep the
    // actual case id available to the machine picker.
    machine: zen ? {
      id: `zen-${machine.id}`, caseId: machine.id,
      w: machine.vbW, h: machine.vbH, mask: null, hole: null,
      shape: [{ x: 0, y: 0, w: machine.vbW, h: machine.vbH }],
    } : { id: machine.id, w: machine.vbW, h: machine.vbH,
               shape: machine.shape,
               mask: machine.maskImage ?? machine.image ?? null,
               // hole is in viewBox units like sx..sh — the mask must
               // scale it identically or backplate and mask drift.
               hole: machine.hole ?? null },
    addons: installedAddons,
    // Which scenery packs are on display — Overview's "Use" acts on it.
    scenery: { backdrop: backdropSrc, gravel: gravelSrc },
    // `pack` lets the panel tell pack-bound fish from loose ones —
    // a fish add-on with a living fish doesn't repeat in Add-ons.
    fish: sim.fish.map((f) => {
      const { id, species, name, hunger, state, pack, life } = f;
      // Each living fish's worst water reading outside its species' ideal
      // band, for the care hints. Older client windows simply don't read
      // the field; a tank that never sends it leaves the hints unchanged.
      const care = life ? sim.careOf(f) : undefined;
      const outside = care && !life?.dead
        ? worstOutsideIdeal(care, readings) : null;
      const temp = outside?.key === "temp" ? care?.tolerance.temp : undefined;
      return { id, species, hunger, state,
        ...(name ? { name } : {}),
        // Starter stand-ins read as such in the Overview — they
        // leave when real fish arrive.
        ...(placeholderIds.has(id) ? { standIn: true } : {}),
        ...(pack !== undefined ? { pack } : {}),
        ...(life ? { health: life.health,
                     sick: life.sick?.disease ?? null,
                     dead: life.dead?.cause ?? null,
                     age: life.age,
                     lifeSpan: care?.lifeSpan } : {}),
        ...(outside ? { outside: { key: outside.key, value: outside.value,
                                   pct: Math.round(outside.pct * 10) / 10,
                                   low: outside.low,
                                   idealMin: temp?.idealMin,
                                   idealMax: temp?.idealMax } } : {}) };
    }),
    waterQuality: sim.waterQuality,
    aquarium: aquariumState(),
    tickCount: sim.tickCount,
    // The stats window reads these; kept as raw counts so it can derive
    // its own guidance (e.g. settled pellets foul the water as they rot).
    food: sim.food.length,
    foodSettled: sim.food.reduce((n, f) => n + (f.settled > 0 ? 1 : 0), 0),
    light: sim.light,
    lighting,
    // Preferences reads this: the switch shows only where the shell
    // can keep the screen on (the Android app).
    keepScreenOn: { available: inAndroidShell(), on: keepScreenOn },
    // Preferences window reads this — `on`/`available` reflect the
    // live GL state (a lost context reports off/unavailable even if
    // the stored preference says on).
    crt: {
      available: crt?.usable ?? false,
      on: crt?.enabled ?? false,
      cfg: crtCfg,
      picture: crtPicture,
    },
    sound: soundCfg,
    effects,
    journal: [...journal],
  });
}

// ---- overview thumbnails --------------------------------------------------
// The panel shows art next to names. Thumbs render from the live
// objects on request (op:"wantThumbs" → op:"thumbs") so state pushes
// stay slim — the panel only asks for keys it hasn't seen. Keys:
// "f:{id}:{species}" for fish, "a:{url}" for add-ons. Species rides
// along because ids can be reused for a different species after the
// tank page reloads under a still-open panel.
const THUMB_W = 38, THUMB_H = 28;
const thumbMemo = new Map<string, string>();
function scaledThumb(cv: HTMLCanvasElement): string | null {
  const s = Math.min(1, THUMB_W / cv.width, THUMB_H / cv.height);
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(cv.width * s));
  out.height = Math.max(1, Math.round(cv.height * s));
  const c = out.getContext("2d")!;
  c.imageSmoothingEnabled = false; // keep the crunch
  c.drawImage(cv, 0, 0, out.width, out.height);
  try { return out.toDataURL("image/png"); }
  catch { return null; }
}
function fishThumb(f: Fish): string | null {
  const key = fishThumbKey(f);
  const hit = thumbMemo.get(key);
  if (hit) return hit;
  const sheet = sheetOf(f);
  if (!sheet) return null; // placeholder fish — nothing to render
  let url: string | null = null;
  // Always the level profile, never whatever pose the fish was in at
  // the moment of the ask: the thumb is memoized for its lifetime.
  try { url = scaledThumb(thumbFrame(sheet)); }
  catch { /* sheet can't render that pose */ }
  if (url) thumbMemo.set(key, url);
  return url;
}
/** A sheet's right-facing profile, box-filtered down to thumb size. */
function thumbFrame(sheet: SpriteSheet): HTMLCanvasElement {
  const pose = restPose(sheet, 1);
  // Cells hold the fish on its side (swimFrame rotates it upright), so
  // the drawn width is cellH and the drawn height cellW.
  const s = Math.min(1, THUMB_W / sheet.meta.cellH, THUMB_H / sheet.meta.cellW);
  return swimCanvas(sheet, 0, pose.mir, pose.g, s);
}
function addonThumb(url: string): string | null {
  const key = `a:${url}`;
  const hit = thumbMemo.get(key);
  if (hit) return hit;
  let cv: HTMLCanvasElement | null = null;
  const i = sheetByPack.get(url);
  if (i !== undefined && fishSheets[i]) {
    try { cv = thumbFrame(fishSheets[i]!); } catch { /* scenery below */ }
  }
  cv ??= gravelByPack.get(url) ?? backdropByPack.get(url)
    ?? decors.find((d) => d.pack === url)?.frames[0] ?? null;
  // Sound add-ons have no art: they list with the sound icon.
  if (!cv && installedAddons.some((a) => a.url === url &&
                                         a.section === "sounds"))
    cv = soundIcon();
  if (!cv) return null;
  const data = scaledThumb(cv);
  if (data) thumbMemo.set(key, data);
  return data;
}

// Keys the tank couldn't serve yet stay pending — a restore lists
// add-ons in state before their packs finish decoding, so the panel's
// first ask can land early. Retried whenever new assets arrive.
const pendingThumbs = new Set<string>();
function serveThumbs(keys: Iterable<unknown>): void {
  const thumbs: Record<string, string> = {};
  // One key→fish map per call — each f: lookup used to scan the roster
  // and rebuild the key string, O(keys × fish) per wantThumbs push.
  const fishByKey = new Map(sim.fish.map((f) => [fishThumbKey(f), f]));
  for (const k of keys) {
    if (typeof k !== "string") continue;
    const data = k.startsWith("f:")
      ? (() => {
          const f = fishByKey.get(k);
          return f ? fishThumb(f) : null;
        })()
      : k.startsWith("a:") ? addonThumb(k.slice(2)) : null;
    if (data) { thumbs[k] = data; pendingThumbs.delete(k); }
    else {
      // Keys that can never resolve or self-heal — a fish that's
      // gone or an add-on no longer installed — drop. Alive fish
      // with no sheet yet (placeholders) stay pending on purpose:
      // a reinstall re-serves them on the next asset import.
      const alive = k.startsWith("f:")
        ? fishByKey.has(k)
        : k.startsWith("a:") &&
          installedAddons.some((a) => a.url === k.slice(2));
      if (alive) pendingThumbs.add(k); else pendingThumbs.delete(k);
    }
  }
  if (Object.keys(thumbs).length) bus.post({ op: "thumbs", thumbs });
}

// Thumb entries keyed to a fish or add-on that's gone can never be
// served again — sweep them on any removal so the maps stay bounded.
function sweepThumbs(): void {
  const alive = (k: string) =>
    k.startsWith("f:")
      ? sim.fish.some((x) => fishThumbKey(x) === k)
      : k.startsWith("a:") &&
        installedAddons.some((a) => a.url === k.slice(2));
  for (const k of [...thumbMemo.keys()]) if (!alive(k)) thumbMemo.delete(k);
  for (const k of [...pendingThumbs]) if (!alive(k)) pendingThumbs.delete(k);
}

/** Run a removal the user asked for, and let the water out once if it
 * took fish with it. */
function fishOutAfter(remove: () => void): void {
  const before = sim.fish.length;
  remove();
  if (sim.fish.length < before) audio.fishOut();
}

function onBusMessage(m: BusMsg): void {
  if (!claim.owned) return; // view-only: the owner answers everything
  // A client can outlive this page load, so it cannot mutate its successor.
  if (!acceptsTankIntent(m, boot)) return;
  if (m.op === "hello") postState(HELLO_MIN_MS);
  else if (m.op === "focusFish") {
    // The Overview's selection spotlights a fish — null lifts it.
    // Selection posts carry the sender's page id and claim the lease;
    // keepAlive beats only renew it. Two Overviews then can't
    // ping-pong the spotlight, and a non-owner's unload can't lift it.
    const from = typeof m.from === "string" ? m.from : "";
    const keepAlive = m.keepAlive === true;
    const fid = typeof m.id === "number" ? m.id : null;
    // An unowned lease (fresh tank load, or a lapse cleared the owner)
    // is claimable by any beat — the first live Overview to ping wins,
    // and the others' beats stay rejected, so still no ping-pong.
    if (keepAlive ? fid !== null &&
                    (from === focusOwner || focusOwner === "")
                  : fid !== null || from === focusOwner) {
      focusId = fid;
      focusOwner = fid === null ? "" : from;
      focusAt = Date.now();
    }
    requestPaint();
  }
  else if (m.op === "install")
    void remoteInstall(m.item as Importable, m.again === true);
  else if (m.op === "installDropped")
    void installDropped(m.url, m.section, m.inner, m.id);
  else if (m.op === "renameFish" && typeof m.id === "number") {
    const f = sim.fish.find((x) => x.id === m.id);
    if (f) renameFish(f, m.name);
  } else if (m.op === "removeFish" && typeof m.id === "number") {
    const id = m.id; // narrowed here; the closure below can't re-narrow m
    // A fish leaving is worth a snapshot too — when the store has no
    // room for it, ask before the fish is gone.
    withCopyThen(() => {
      if (sim.removeFish(id)) {
        audio.fishOut();
        sweepThumbs();
        saveTank();
        requestPaint(); // the hole opens at once, even while paused
      }
    });
  } else if (m.op === "removeAddon" &&
             typeof m.url === "string" && m.url !== "") {
    const url = m.url;
    fishOutAfter(() => removeAddon(url));
    // The removed art clears at once, even while paused — the same as
    // the removeFish branch above.
    requestPaint();
  } else if (m.op === "useAddon" &&
             typeof m.url === "string" && m.url !== "") {
    useScenery(m.url);
  } else if (m.op === "emptyTank") {
    fishOutAfter(emptyTank);
  } else if (m.op === "wantThumbs" && Array.isArray(m.keys)) {
    serveThumbs(m.keys);
  } else if (m.op === "changeWater") {
    changeWater({ fraction: m.fraction as number, temp: m.temp as number });
  } else if (m.op === "keepScreenOn" && typeof m.on === "boolean") {
    setKeepScreenOn(m.on);
  } else if (m.op === "cleanFilter") {
    cleanFilter();
  } else if (m.op === "heaterTarget") {
    setHeater(m.value);
  } else if (m.op === "addMedicine") {
    addMedicine(m.id, m.ml);
  } else if (m.op === "simSpeed") {
    setSimSpeed(m.value);
  } else if (m.op === "crtEnabled") {
    setCrt(m.on === true);
  } else if (m.op === "crtConfig") {
    applyCrtConfig(m.cfg);
  } else if (m.op === "crtPicture") {
    setCrtPicture(m.on === true);
  } else if (m.op === "lighting") {
    applyLighting(m.lighting);
  } else if (m.op === "soundConfig") {
    applySoundConfig(m.cfg);
  } else if (m.op === "effectsConfig") {
    applyEffects(m.cfg);
  } else if (m.op === "machine" && typeof m.id === "string") {
    const nm = machineById(m.id);
    // Selecting the displayed case must also cancel a pending replacement.
    if (nm) applyMachine(nm);
  } else if (m.op === "soundsLoaded") {
    // The panel page dropped sound files into the shared IndexedDB
    // store — re-read it and decode just the records it names
    // (sndsGet can't filter by name; the read is still whole), then
    // optionally play the named record as feedback. Decoding the
    // whole store on every drop did up to 64 MB of WAV decode the
    // bank already had.
    void sndsGet().then((recs) => {
      if (!recs?.length) return;
      const names = Array.isArray(m.names)
        ? new Set(m.names.filter(
            (n): n is string => typeof n === "string"))
        : null;
      // A sender that names none predates the names field — decode
      // the store as before rather than silently skipping the drop.
      const fresh = names ? recs.filter((r) => names.has(r.name)) : recs;
      if (!fresh.length) {
        console.warn("soundsLoaded names matched no store records",
          [...names ?? []]);
        return;
      }
      // Returned, so the outer catch sees addWavs rejections too.
      return audio.addWavs(fresh).then(() => {
        if (typeof m.name === "string") audio.playImported(m.name);
        audio.startAmbient();
      });
    }).catch((e) => console.warn("snd reload failed:", e));
  }
}

/** Overview's "Use": show this pack's backdrop/gravel art. A pack can
 * supply either or both (aspect decides at decode); a url that
 * produced neither just resyncs the panel. Persists through the save
 * so the choice survives relaunch. */
function useScenery(url: string): void {
  const bd = backdropByPack.get(url), gr = gravelByPack.get(url);
  if (!bd && !gr) { postState(); return; }
  if (bd) chooseScenery("backdrop", url);
  if (gr) chooseScenery("gravel", url);
  applySceneryChoice();
  saveTank(); // also retags the panel's row now, not on the next tick
}

/** installDropped requests in flight, by url. */
const droppedInFlight = new Map<string, number>();
/** How often Remove has deleted a dropped file's bytes, by url: an
 * install that read them before the delete must not record them. */
const bytesDeleted = new Map<string, number>();
/** Per-URL install generation: Remove bumps it, and an in-flight
 * install (downloadAddon) that started before the bump must not apply
 * or record its add-on. Like bytesDeleted but for archive add-ons,
 * whose Remove leaves no byte deletion to notice. */
const installGen = new Map<string, number>();

/** Uninstall an add-on: drops it from the saved list (it won't restore
 * next launch) and clears this session's contributions — its fish, its
 * decor, and gravel/backdrop it supplied. Sprite sheets stay loaded so
 * other fish's sheetIdx bindings don't shift. `keepBytes` leaves a
 * dropped add-on's stored file alone, for a drop that replaced it. */
function removeAddon(url: string,
                     opts: { persist?: boolean; keepBytes?: boolean } = {}):
    void {
  // Cancel any in-flight install for this url: a download that started
  // before the Remove must not apply or record the add-on afterwards.
  // Done before the unknown-add-on early return — an install in flight
  // means the add-on is not in the saved list yet, and the Remove still
  // wins. Clearing the slot lets a fresh install start cleanly instead
  // of riding the cancelled run.
  installGen.set(url, (installGen.get(url) ?? 0) + 1);
  installsInFlight.delete(url);
  const persist = opts.persist !== false;
  // A url ending in "/" names a group: every add-on dropped under that
  // folder or disc image (local:<name>/…) goes with one Remove, as a
  // dropped .azpack folder does. No real url ends in "/", so the two
  // never mix.
  const { hit } = addonMatch(url);
  const gone = installedAddons.filter((a) => hit(a.url));
  // Unknown add-on — no teardown or persist, but push fresh state so a
  // stale panel resyncs now instead of waiting for the heartbeat.
  if (!gone.length) {
    postState();
    return;
  }
  // A removal is the moment a revert earns its keep: snapshot first —
  // and when the store has no room for the copy, ask before removing.
  if (persist) withCopyThen(() => removeAddonNow(url, opts, gone));
  else removeAddonNow(url, opts, gone);
}
/** Match an add-on url, or a folder/disc-image group ending in "/". */
function addonMatch(url: string): {
  group: boolean; hit: (u: string | undefined) => boolean;
} {
  const group = url.endsWith("/");
  return { group,
           hit: (u) => u !== undefined &&
             (group ? u.startsWith(url) : u === url) };
}
/** removeAddon's teardown, run after the "as it was" copy landed (or
 * the owner went ahead without it). */
function removeAddonNow(url: string,
                        opts: { persist?: boolean; keepBytes?: boolean },
                        gone: Importable[]): void {
  if (url === PHOTO_STORE_KEY) { uninstallPhoto(opts); return; }
  const persist = opts.persist !== false;
  const { group, hit } = addonMatch(url);
  for (let i = installedAddons.length - 1; i >= 0; i--)
    if (hit(installedAddons[i]!.url)) installedAddons.splice(i, 1);
  // Species no remaining installed pack still provides — legacy fish
  // (no pack url) only drop when theirs is truly orphaned.
  const species = new Set(gone.map((a) => a.inner));
  const orphaned = new Set([...species].filter((s) =>
    !installedAddons.some((a) => a.section === "fish" && a.inner === s)));
  for (const f of [...sim.fish])
    if ((f.pack !== undefined && hit(f.pack)) ||
        (f.pack === undefined && f.species && orphaned.has(f.species)))
      sim.removeFish(f.id);
  for (let i = decors.length - 1; i >= 0; i--)
    if (hit(decors[i]!.pack)) decors.splice(i, 1);
  syncCover();
  // A piece in hand may just have left; with none left, so does the mode.
  if (arrangeDrag && !decors.includes(arrangeDrag.d)) endArrangeDrag(false);
  if (arranging && !decors.length) setArrange(false);
  for (const k of [...gravelByPack.keys()])
    if (hit(k)) gravelByPack.delete(k);
  for (const k of [...backdropByPack.keys()])
    if (hit(k)) backdropByPack.delete(k);
  // Fall back to the most recent remaining pack's art — Map order is
  // insertion order, so the last key is the newest survivor.
  if (hit(gravelSrc)) {
    const prev = [...gravelByPack.keys()].pop();
    gravelCv = prev !== undefined ? gravelByPack.get(prev)! : null;
    gravelSrc = prev ?? "";
  }
  if (hit(backdropSrc)) {
    const prev = [...backdropByPack.keys()].pop();
    backdropCv = prev !== undefined ? backdropByPack.get(prev)! : null;
    backdropSrc = prev ?? "";
  }
  // Removing the chosen pack makes its stand-in the choice.
  if (hit(sceneryChoice.gravel)) chooseScenery("gravel", gravelSrc);
  if (hit(sceneryChoice.backdrop)) chooseScenery("backdrop", backdropSrc);
  // Sounds this add-on put in the bank leave it — unless a surviving
  // add-on claims the same record name.
  const dropSnds = orphanedSounds(gone, installedAddons);
  if (dropSnds.length) {
    audio.removeWavs(dropSnds);
    void sndsRemove(dropSnds)
      .catch((e) => console.warn("snd removal failed:", e));
  }
  for (const s of orphaned) sheetBySpecies.delete(s);
  for (const k of [...sheetByEntry.keys()])
    if (group ? k.startsWith(url) : k.startsWith(`${url}\n`))
      sheetByEntry.delete(k);
  // Drop every reverse entry still naming this pack — whole-pack and
  // entry slots alike. A slot a rebind handed to another pack maps to
  // that URL instead and is left alone.
  for (const [k, v] of packBySheet)
    if (hit(v)) packBySheet.delete(k);
  for (const k of [...sheetByPack.keys()])
    if (hit(k)) sheetByPack.delete(k);
  for (const k of [...wholePackUrls])
    if (hit(k)) wholePackUrls.delete(k);
  // A dropped pack's stored bytes are the only copy — uninstall
  // deletes them (archive packs keep their cache entries).
  if (!opts.keepBytes)
    for (const a of gone)
      if (isLocalPack(a.url)) {
        bytesDeleted.set(a.url, (bytesDeleted.get(a.url) ?? 0) + 1);
        void packDelete(a.url)
          .catch((e) => console.warn("pack delete failed:", e));
      }
  // Drop thumb state that can only rot: this pack's own memo and any
  // queued ask, plus entries for fish that no longer exist anywhere.
  for (const a of gone) {
    thumbMemo.delete(`a:${a.url}`);
    pendingThumbs.delete(`a:${a.url}`);
  }
  sweepThumbs();
  if (persist) saveTank(); // persists and pushes fresh state to the panel
  requestPaint(); // removed fish and decor vanish at once
}

// Bumped by Empty Tank — an install that was fetching when the wipe
// ran discards its results instead of repopulating the emptied tank.
let tankEpoch = 0;

/** The Overview's danger button: uninstall every add-on (removes its
 * fish, decor and scenery) then release whatever fish remain —
 * bundled-pack or legacy fish no add-on claimed. Preferences, water
 * and the sound bank stay; scenery leaves with its add-on, so the
 * default gradient backdrop returns. */
function emptyTank(): void {
  // Empty Tank is the biggest throw-away there is: snapshot first —
  // and when the store has no room for the copy, ask before emptying.
  withCopyThen(emptyTankNow);
}
function emptyTankNow(): void {
  tankEpoch++;
  dropDecode?.cancel(); // a decode still running works on a dead tank
  dropDecode = null;
  // A photo still being read must not land in the emptied tank, and
  // one that is installed leaves with everything else.
  uninstallPhoto({ persist: false });
  // Nothing is left to reconcile: the empty roster is final (saves as
  // v=2), so a relaunch keeps the tank empty.
  rosterComplete = true;
  // Each removal tears down its own contributions; persist once at
  // the end instead of serializing the whole tank per add-on.
  for (const a of [...installedAddons])
    removeAddon(a.url, { persist: false });
  for (const f of [...sim.fish]) sim.removeFish(f.id);
  sweepThumbs();
  requestPaint();
  saveTank(); // persists the empty roster and resyncs the panel
}

// Bus messages cross a page boundary — validate before trusting them.
const KNOWN_SECTIONS = new Set(COLLECTIONS.map((c) => c.section));
const installsInFlight = new Map<string, Promise<void>>();
async function remoteInstall(it: Importable, again: boolean): Promise<void> {
  if (!isArchiveUrl(it?.url) ||
      !KNOWN_SECTIONS.has(it.section) ||
      typeof it.inner !== "string" || !it.inner.trim()) {
    bus.post({ op: "installFailed", url: it?.url ?? "",
               error: "invalid add-on item" });
    return;
  }
  // installAddon reports the outcome to the panel itself.
  await installAddon(it, again).catch(() => {});
}

/** A picture dropped on the Import Add-ons window: that window stored
 * its bytes under a local: key in the shared IndexedDB (as a drop on
 * the tank does) and asks the tank to put it in, since the tank owns
 * the sim. Decoded fresh, not through fetchAddon's memo: a re-drop
 * under the same name replaces the stored bytes. Only scenery travels
 * this way; the window sends no packs. */
async function installDropped(url: unknown, section: unknown,
                              inner: unknown, id: unknown): Promise<void> {
  if (typeof url !== "string" || !isLocalPack(url)) {
    console.warn("installDropped: invalid request", url);
    return;
  }
  let added = false;
  droppedInFlight.set(url, (droppedInFlight.get(url) ?? 0) + 1);
  try {
    // The sections a dropped Mac picture can be: see macPicture in
    // drop.ts.
    if ((section !== "backgrounds" && section !== "gravel" &&
         section !== "accessories") ||
        typeof inner !== "string" || !inner.trim()) {
      console.warn("installDropped: invalid request", url, section);
      return;
    }
    // A full set of copies takes no more, as the tank's own drop says.
    const refusal = decorRefusal(decors, { section, url });
    if (refusal) {
      dropSay(refusal);
      return;
    }
    const epoch = tankEpoch;
    const deletions = bytesDeleted.get(url) ?? 0;
    try {
      const usable = usablePacks(await importAddon(url), section);
      if (!claim.owned || epoch !== tankEpoch) return;
      // A Remove while decoding deleted the bytes just read, and wins.
      if ((bytesDeleted.get(url) ?? 0) !== deletions) return;
      if (!usable.length) throw new Error(usableProblem(section));
      replaceOtherKind(url, section);
      for (const r of usable)
        handleImages(r.images.values(), url, section, true);
      recordInstall({ section, inner, url });
      added = true;
      dropSay(`Added ${inner}.`);
    } catch (e) {
      console.warn(`installDropped: ${url}:`, e);
      dropSay(`Couldn't add ${inner}.`);
    }
  } finally {
    // The window stored the bytes before asking: whatever kept them
    // from an add-on, nothing else would ever delete them, unless a
    // request for the same name still waits to read them.
    const waiting = droppedInFlight.get(url)! - 1;
    if (waiting) droppedInFlight.set(url, waiting);
    else droppedInFlight.delete(url);
    if (claim.owned && !added && !waiting && !installedAddons.some((a) => a.url === url))
      void packDelete(url).catch(() => {});
    // Answer the window that asked, by its request id.
    if (typeof id === "string")
      bus.post({ op: "droppedResult", url, id, ok: added });
  }
}

/** A drop under the name of an installed add-on replaces it: its
 * stored bytes are already the new file's. A file of another kind (an
 * extensionless Mac file can be a gravel one day and a backdrop the
 * next) takes the old add-on out first, as Remove would, or the old
 * record would restore the new bytes as the wrong kind. */
function replaceOtherKind(url: string, section: string): void {
  if (installedAddons.some((a) => a.url === url && a.section !== section))
    removeAddon(url, { keepBytes: true });
}

/** Add an add-on to the tank: the one install path for the Import
 * Add-ons window's requests and the first-run starter set. Acks the
 * outcome over the bus either way (the panel may be waiting on this
 * url), and rejects on failure. */
function installAddon(it: Importable, again: boolean): Promise<void> {
  // The panel's retry timeout can fire while the original fetch is still
  // running, and a starter install can overlap a panel request: a second
  // request for the same url rides the first instead of double-installing.
  const running = installsInFlight.get(it.url);
  if (running) {
    if (!again) return running;
    // "Add Again" means one more copy — riding the in-flight run would
    // install just the one. Chain a real install behind it. The guard
    // is defensive: the anchor's own finally clears its slot before any
    // tail runs (it attaches first), so the slot is already gone or
    // holds a newer run — an unconditional delete could drop that
    // newer registration and let two installs overlap.
    return running.then(() => {
      if (installsInFlight.get(it.url) === running)
        installsInFlight.delete(it.url);
      return installAddon(it, again);
    });
  }
  // A restore may have landed this add-on while the panel's detail fetch
  // was in flight — unless the user clicked "Add again", that's a dup.
  if (!again && installedAddons.some((a) => a.url === it.url)) {
    importPanel.notify({ op: "installed", url: it.url });
    bus.post({ op: "installed", url: it.url });
    return Promise.resolve();
  }
  // A fish pack can't be added past the population cap, nor a plant
  // past its copy cap — refuse up front so the panel explains it
  // instead of fetching for nothing.
  const refusal = fishRefusal(it.section) ?? decorRefusal(decors, it);
  if (refusal) {
    bus.post({ op: "installFailed", url: it.url, error: refusal });
    return Promise.reject(new Error(refusal));
  }
  const run = downloadAddon(it).then(() => {
    // The in-page add-on window marks it too, so it offers Add Again.
    // recordInstall's save already pushed fresh state.
    importPanel.notify({ op: "installed", url: it.url });
    bus.post({ op: "installed", url: it.url });
  }, (e: unknown) => {
    // String(e) would ship "Error: https://archive.org/…long-url…: 404"
    // to the panel's status line — send the one-line explanation.
    bus.post({ op: "installFailed", url: it.url,
               error: installProblem(e) });
    throw e;
  }).finally(() => {
    // Identity guard: a settling run must not delete a newer run's
    // slot if a queued tail already re-registered the url.
    if (installsInFlight.get(it.url) === run)
      installsInFlight.delete(it.url);
  });
  installsInFlight.set(it.url, run);
  return run;
}

async function downloadAddon(it: Importable): Promise<void> {
  const start = { epoch: tankEpoch, gen: installGen.get(it.url) ?? 0 };
  const rs = await fetchAddon(it.url);
  // The tank was emptied or the add-on removed while this pack was
  // fetching — applying it now would undo the user's action.
  let reason = installCancelReason(start,
    { epoch: tankEpoch, gen: installGen.get(it.url) ?? 0 });
  if (!claim.owned) throw new Error("This copy of the tank is view only.");
  if (reason) throw new Error(reason);
  const usable = usablePacks(rs, it.section);
  if (!usable.length) throw new Error(usableProblem(it.section));
  const parts = usable.filter((r) => r.sheets.size).length;
  // Every pack of a multi-pack fish add-on adds a fish: all or none.
  const refusal = fishRefusal(it.section, parts);
  if (refusal) throw new Error(refusal);
  for (const r of usable) {
    if (r.sheets.size)
      handleSheets(r.sheets, it.inner, it.url, it.section, true,
                   r.care, r.entry, parts);
    if (r.images.size)
      handleImages(r.images.values(), it.url, it.section, true);
    if (it.section === "tanks" && r.layout?.items.length)
      handleLayout(r.layout, it.url, true);
  }
  // One batch across resources: dedupes names globally, plays the
  // feedback once, and a decode failure can't fail the install. The
  // listing's qualified `inner` is the record identity — a sibling
  // stem installed separately mustn't overwrite under the basename.
  const sounds = usable.flatMap(
    (r) => qualifySoundItemName(r.sounds, it.inner));
  let storedNames: string[] = [];
  if (sounds.length)
    await handleSounds(sounds)
      // handleSounds dedupes colliding names in place — record the
      // final ones, and only on success: a failed decode must not
      // claim provenance over records never written.
      .then(() => { storedNames = sounds.map((s) => s.name); })
      .catch((e) => console.warn("sound install skipped:", e));
  // Re-check after the awaits: a wipe or removal during sound decode
  // would otherwise record an add-on whose fish are already gone.
  reason = installCancelReason(start,
    { epoch: tankEpoch, gen: installGen.get(it.url) ?? 0 });
  if (!claim.owned) throw new Error("This copy of the tank is view only.");
  if (reason) throw new Error(reason);
  recordInstall(it, storedNames); // saveTank() inside pushes fresh state
}

// ---- pause -----------------------------------------------------------------
// Stops hunger, rot, filtration, and the day/night clock while the app
// stays interactive (render, CRT, saves). Keyboard P / Tank ▸ Pause.
const PAUSE_KEY = "finsical:paused";
let paused = readPreference(PAUSE_KEY) === "1";
function setPaused(on: boolean): boolean {
  if (paused !== on) {
    paused = on;
    // Pause is also a feed-hover input — without a pointer event the
    // affordance would lag the state until the mouse next moved.
    syncFeedHover();
    requestPaint(); // the banner comes and goes without a tick
    savePreference(PAUSE_KEY, on ? "1" : "0");
    postState();
    say(paused ? "Tank paused." : "Tank running.");
  }
  return paused;
}

// ---- fish names -----------------------------------------------------------
// AquaZone's Options > Names: a tag on every fish at once (the hover
// balloon names one). Keyboard N / Tank > Fish Names; remembered.
// Declared here for the TDZ reason above: postState() reads it.
const NAMES_KEY = "finsical:names";
let namesOn = readPreference(NAMES_KEY) === "1";
/** Turn the name tags on or off; returns the new flag for the native
 * menu's checkmark. */
function setNames(on: boolean): boolean {
  if (namesOn !== on) {
    namesOn = on;
    if (!on) nameTags.clear();
    else fishTip.style.display = "none"; // the tags replace the tip
    requestPaint(); // tags follow the next render
    savePreference(NAMES_KEY, on ? "1" : "0");
    postState();
    say(namesOn ? "Name tags on." : "Name tags off.");
  }
  return namesOn;
}

// ---- CRT effect ------------------------------------------------------------
// Optional tube emulation (web/crt.ts): the 320×200 canvas becomes a
// texture for a device-resolution shader. Off = untouched 2D path.
const CRT_KEY = "finsical:crt";
const CRT_CFG_KEY = "finsical:crt-cfg";
/** Take a Picture captures through the tube shader when this is on and
 *  the CRT is running; the clean 2D capture stays the default. */
const CRT_PICTURE_KEY = "finsical:crt-picture";
const crt = initCrt(canvas);
let crtOn = false;
let crtCfg: CrtConfig = sanitizeCrtConfig(readJsonPreference(CRT_CFG_KEY));
let crtPicture = readPreference(CRT_PICTURE_KEY) === "1";
crt?.configure(crtCfg);
function setCrt(on: boolean): void {
  const was = crtOn;
  crtOn = crt !== null && on;
  crt?.setEnabled(crtOn);
  // Toggling the tube swaps which element holds the picture (#crt for
  // the glass, #tank otherwise) and can change that element's box, so
  // drop the cached rects the pointer and placement code read.
  dropRects();
  // Enabling sizes the WebGL buffer, which clears it: redraw now
  // rather than show black until the next tick.
  if (crtOn) requestPaint();
  if (crt !== null) {
    savePreference(CRT_KEY, crtOn ? "1" : "0");
  }
  // Report even when GL is missing — the prefs checkbox needs the
  // "can't enable" answer either way.
  syncFlyback();
  postState();
  if (announceReady) {
    if (crtOn !== was) say(crtOn ? "CRT effect on." : "CRT effect off.");
    else if (on && crt === null)
      say("The CRT effect is not available in this browser.");
  }
}
/** Whether Take a Picture captures through the tube shader. Persisted
 *  independently of the CRT switch so the choice survives a toggle. */
function setCrtPicture(on: boolean): void {
  crtPicture = on;
  savePreference(CRT_PICTURE_KEY, on ? "1" : "0");
  postState();
}
/** Ring the degauss coil — the raster wobble plus the BWONG. Silent
 * no-op while the tube is off or dead. */
function degaussTube(): void {
  // Dead tube — nothing to degauss; don't play the BWONG either.
  if (!crtOn || !crt?.usable) return;
  crt.degauss();
  // Menu/keyboard paths may carry activation — degauss() itself stays
  // silent when the context can't run, but unlock() costs nothing.
  audio.unlock();
  audio.degauss();
}
/** Merge a partial config (prefs slider) onto the current one, clamp,
 * persist — and apply to the shader when it exists. Works with GL
 * unavailable so the settings still save for next launch. */
function applyCrtConfig(raw: unknown): void {
  const merged: Record<string, unknown> = { ...crtCfg };
  if (raw && typeof raw === "object")
    for (const [k, v] of Object.entries(raw))
      if (v !== undefined) merged[k] = v;
  crtCfg = sanitizeCrtConfig(merged);
  crt?.configure(crtCfg);
  requestPaint(); // slider drags show up at once
  savePreference(CRT_CFG_KEY, JSON.stringify(crtCfg));
  postState();
}
// Machine selection is declared up here, not in the machine-case
// section — setCrt below calls postState() during module eval, and a
// let/TDZ read would throw (silently, inside that try) before a later
// declaration ran.
// localStorage access itself can throw where storage is blocked — a
// bare read here would abort module eval entirely; savedMachineId
// owns the catch and always returns a valid id.
let machine: Machine = machineById(savedMachineId())!;
let zen = false;

// ---- sound settings ------------------------------------------------------
// Volume, mute and the bubble/ambience switches. Declared before the
// setCrt call below for the same TDZ reason: postState() reads them.
const SOUND_KEY = "finsical:sound";
let soundCfg: SoundConfig = loadSoundConfig(readJsonPreference(SOUND_KEY));
function configureAudio(): void {
  audio.setVolume(soundCfg.volume);
  audio.setMuted(soundCfg.muted);
  audio.setOptions({ bubbles: soundCfg.bubbles, ambient: soundCfg.ambient,
                     music: soundCfg.music });
  syncFlyback();
}
/** The flyback whine follows two switches: the Monitor pane's opt-in
 *  and the tube actually running. Sound it only when both hold — the
 *  policy lives here, the synth in TankAudio. */
function syncFlyback(): void {
  audio.setFlyback(soundCfg.flyback && crtOn);
}
configureAudio();
/** Merge a partial config (Sound pane, Mute Sound, the M key) onto the
 * current one, sanitize, persist and apply. */
function applySoundConfig(raw: unknown): void {
  const merged: Record<string, unknown> = { ...soundCfg };
  if (raw && typeof raw === "object")
    for (const [k, v] of Object.entries(raw))
      if (v !== undefined) merged[k] = v;
  soundCfg = sanitizeSoundConfig(merged);
  configureAudio();
  savePreference(SOUND_KEY, JSON.stringify(soundCfg));
  postState();
}
const toggleMute = (): boolean => {
  audio.unlock(); // Tank > Mute Sound can be the first gesture
  applySoundConfig({ muted: !soundCfg.muted });
  say(soundCfg.muted ? "Sound muted." : "Sound on.");
  // The native menu's checkmark reads the reply, so it is right at once.
  return soundCfg.muted;
};

// ---- fish music -----------------------------------------------------------
// Sound > Fish music: a fish that turns its corner plays one soft note
// from a pentatonic scale, deeper fish lower and night an octave down
// (web/fishmusic.ts). Off unless the user asks for it.
const musicGate = new NoteGate();
/** The state each fish was in last tick. A WeakMap so a fish removed
 * from the tank takes its entry with it — no roster bookkeeping, and
 * no id that could be reused. */
const musicState = new WeakMap<Fish, FishState>();
/** One fish's note, if the gate lets one through this tick. `at` is
 * anywhere in the tank: the fish itself, or the pellet it ate. */
function playNote(at: { x: number; y: number }, octave: number,
                 gain: number): void {
  // Ask the switch before the gate: a note that cannot sound must not
  // spend a slot, or turning Fish music on would open on a gate still
  // warm with notes nobody heard.
  if (!soundCfg.music) return;
  if (!musicGate.try(sim.tickCount)) return;
  const n = noteFor(at, TANK, sim.light < WAKE_LIGHT, octave);
  audio.note(n.freq, n.pan, gain);
}

// ---- tank effects --------------------------------------------------------
// The drawn extras the original game never had — each a checkbox on
// Preferences' Effects pane (web/effects.ts lists them), all on by
// default so the tank keeps its looks until a box clears. Declared
// with the other flags: the setCrt call below posts state during
// module eval, and postState() reads this.
const EFFECTS_KEY = "finsical:effects";
let effects: EffectsConfig = sanitizeEffects(readJsonPreference(EFFECTS_KEY));
/** Merge a partial config (the Effects pane's boxes) onto the current
 * one, persist and apply — a switched-off effect clears its in-flight
 * visuals at once rather than playing them out. */
function applyEffects(raw: unknown): void {
  effects = sanitizeEffects(raw, effects);
  if (!effects.splashes) {
    ripples.length = 0;
    splashes.length = 0;
    pops.length = 0;
  }
  if (!effects.surface) {
    // Calm the springs: the next render draws the flat resting line
    // instead of freezing a mid-wave waterline.
    surface.h.fill(0);
    surface.v.fill(0);
  }
  if (!effects.snail) {
    snail = null;
    // Re-arm the wait so a switch back on doesn't invite it in at
    // once.
    snailNextAt = snailRevisitAt(sim.tickCount);
  }
  if (!effects.cat) {
    // A paw already reaching down leaves at once; the same re-armed
    // wait as the snail's.
    pawVisit = null;
    pawSwatted.clear();
    pawNextAt = pawRevisitAt(sim.tickCount);
  }
  requestPaint(); // the change shows at once, even while paused
  savePreference(EFFECTS_KEY, JSON.stringify(effects));
  postState();
}

// ---- auto-feeder ---------------------------------------------------------
// The original's scheduled feeding: while armed, a pinch of pellets drops
// every 45 minutes of aquarium time — the feeder clock in core/aquarium, so
// the schedule agrees with hunger at any speed and resumes mid-cycle after a
// restore. A frozen (0x) or paused tank doesn't feed, and an empty tank or a
// pile-up skips the drop entirely.
// Declared up here like the other flags: the setCrt call below runs
// postState() during module eval, and a later `let` would TDZ-throw.
const AUTOFEED_KEY = "finsical:autofeed";
const AUTOFEED_MAX_FOOD = 4;
let autoFeed = readPreference(AUTOFEED_KEY) === "1";

try { setCrt(localStorage.getItem(CRT_KEY) === "1"); }
catch { /* storage unavailable — default off */ }

// ---- machine case -----------------------------------------------------
// The window has no native chrome — the "computer" around the tank is
// a rendered image (web/machines.ts) layered OVER the aquarium so its
// transparent glass and baked reflections stay on top of the water.
// #screenback paints unlit-glass black into the aperture behind the
// tank; the native mask refills the same aperture so the window keeps
// a screen-shaped silhouette instead of a see-through hole.
// Last --glare value written to the shell — setProperty every frame
// would re-style the masked image for nothing.
let lastGlare = -1;
const machineEl = document.getElementById("machine")!;
const shellEl = document.getElementById("shell")!;
const screenEl = document.getElementById("screen")!;
// On body, like the Get Info card: #screen's stacking context paints
// under #machine, so tags inside it slid under the glass reflections.
const nameTags = mountNameTags(document.body);
/** Half the drawn height of a stand-in fish, whose sheet reports none. */
const PLACEHOLDER_HALF_H = 6;
/** Tag slots reused frame to frame: syncNameTags runs every frame
 * while Fish Names is on, so fresh objects per fish per frame churned
 * the GC for nothing. */
const tagSlots: { id: number; label: string; x: number;
                  top: number; bottom: number }[] = [];
/** Put a tag on every fish but the one whose Get Info card is open
 * (the card names it, right where its tag would go). Placed through
 * the same mapping as the card, so the tags follow the CRT's warp. */
function syncNameTags(): void {
  if (!namesOn || bootActive(bootT0)) return;
  // The cached rect (dropped by resize, scroll and layoutMachine),
  // not a fresh layout read: the previous frame's tag style writes
  // already invalidated layout, so a getBoundingClientRect here would
  // force a synchronous layout pass on every frame. Same elements as
  // pictureEl(): the glass while the tube draws, the tank otherwise.
  // The decision is made once so the rect and the per-fish mapping
  // cannot disagree if the tube flips mid-frame.
  const throughCrt = crtMapsPointer();
  const r = throughCrt ? crtClientRect() : tankRect();
  const carded = infoCard?.fish;
  const surface = tankToClient(TANK.width / 2, SURFACE + 1, r).y;
  let n = 0;
  // Without the tube the mapping is one affine — tankToClient's
  // contain math, computed once here instead of twice per fish.
  const { s, ox, oy } = tankMap(r, TANK);
  for (const f of sim.fish) {
    if (f === carded) continue;
    const hh = (f.halfH ?? PLACEHOLDER_HALF_H) * f.scale;
    // The tag pins just above the fish's back and may ride down to
    // its belly (nametags.ts clamps by the two y values).
    let px: number, top: number, bottom: number;
    if (throughCrt) {
      const up = tankToClient(f.x, f.y - hh, r);
      px = up.x;
      top = up.y;
      bottom = tankToClient(f.x, f.y + hh, r).y;
    } else {
      px = ox + f.x * s;
      top = oy + (f.y - hh) * s;
      bottom = oy + (f.y + hh) * s;
    }
    const t = tagSlots[n] ??
      (tagSlots[n] = { id: 0, label: "", x: 0, top: 0, bottom: 0 });
    t.id = f.id; t.label = fishLabel(f); t.x = px;
    t.top = top; t.bottom = bottom;
    n++;
  }
  tagSlots.length = n;
  nameTags.sync(tagSlots, r, surface);
}
// Cosmetic layer — recreate #screenback and enforce sibling order when
// stale markup is detected (#machine/#shell/#screen must still exist).
let backEl = document.getElementById("screenback");
if (!backEl) {
  backEl = document.createElement("div");
  backEl.id = "screenback";
}
// A stale index.html nests #screen inside #machine — the art then
// paints UNDER the tank (and #machine's pointer-events:none swallows
// tank clicks). Enforce backplate → screen → machine regardless.
if (!backEl.isConnected ||
    backEl.parentElement !== machineEl.parentElement ||
    screenEl.parentElement !== machineEl.parentElement ||
    !(backEl.compareDocumentPosition(screenEl) &
      Node.DOCUMENT_POSITION_FOLLOWING) ||
    !(screenEl.compareDocumentPosition(machineEl) &
      Node.DOCUMENT_POSITION_FOLLOWING))
  machineEl.before(backEl, screenEl);

// A separate SVG puts rear glass below the live tank, not just below
// the front image inside an SVG that is already above the water.
const rearShellEl = shellEl.cloneNode(false) as SVGSVGElement;
rearShellEl.id = "shell-back";
backEl.before(rearShellEl);

function layoutMachine(): void {
  dropRects(); // the tank and glass may have moved with the aperture
  // The browser's menu bar is fixed over the page top — letterbox
  // into the room below it so it never covers the case's crown or,
  // on Bare, the tank's top feed rows. Hidden/absent (zen, native,
  // old markup) measures 0 and the layout is unchanged.
  const barH = document.getElementById("menubar")?.offsetHeight ?? 0;
  const w = machineEl.clientWidth, h = machineEl.clientHeight - barH;
  if (!w || h <= 0) return;
  // Zen is the desk picture: only the glass, filling the room at a
  // whole-number device scale. The case art hides by CSS; the layout
  // below is the cased path.
  if (zen) { layoutZenFill(w, h, barH); return; }
  // Both art layers use the same viewport as the tank's placement.
  for (const shell of [shellEl, rearShellEl]) {
    shell.style.top = `${barH}px`;
    shell.style.height = `${h}px`;
  }
  // preserveAspectRatio=meet letterboxes the shell — land the screen
  // and its backplate on the same scaled + offset rects as the art's
  // glass. Computed, not CSS-percentage'd, so browser dev (no native
  // aspect enforcement) stays aligned too.
  const s = Math.min(w / machine.vbW, h / machine.vbH);
  const ox = (w - machine.vbW * s) / 2;
  const oy = barH + (h - machine.vbH * s) / 2;
  screenEl.style.left = `${ox + machine.sx * s}px`;
  screenEl.style.top = `${oy + machine.sy * s}px`;
  screenEl.style.width = `${machine.sw * s}px`;
  screenEl.style.height = `${machine.sh * s}px`;
  // The drop note rides the glass, and the bezel art above it clips
  // anything taller than the aperture: on a small screen the note
  // shrinks its font so the whole text stays on the glass. Looked up,
  // not held: layoutMachine runs before the note element is created.
  const note = document.getElementById("dropmsg");
  if (note) {
    if (machine.sh * s < 120) {
      note.style.fontSize = "8px";
      note.style.lineHeight = "10px";
    } else {
      note.style.fontSize = "";
      note.style.lineHeight = "";
    }
  }
  // The CRT canvas spans the whole glass, not just the tank, so the
  // height/width pots can grow the raster into the aperture's black
  // margins. Offsets are relative to #screen, its parent.
  // Pixel-art scaling (rasterZoom): a cased tank's upscales snap to
  // integer multiples on the device grid and letterbox inside the
  // glass; Bare fills. containPoint() maps clicks off the canvas's
  // own rect, so the letterbox needs no pointer change.
  const aw = machine.sw * s, ah = machine.sh * s;
  const k = Math.min(aw / TANK.width, ah / TANK.height);
  const dpr = window.devicePixelRatio || 1;
  const ik = rasterZoom(machine, k, dpr);
  // Sub-1x can't be pixel-crisp anyway — a smooth downscale beats a
  // ragged pixelated one in a tiny window.
  canvas.style.imageRendering = ik >= 1 ? "pixelated" : "auto";
  canvas.style.width = `${TANK.width * ik}px`;
  canvas.style.height = `${TANK.height * ik}px`;
  // Center on the device grid too — a half-px offset unevenly clips
  // the raster's edge columns.
  canvas.style.left = `${Math.round((aw - TANK.width * ik) / 2 * dpr) / dpr}px`;
  canvas.style.top = `${Math.round((ah - TANK.height * ik) / 2 * dpr) / dpr}px`;
  const glass = glassRect(machine);
  crtEl.style.left = `${(glass.x - machine.sx) * s}px`;
  crtEl.style.top = `${(glass.y - machine.sy) * s}px`;
  crtEl.style.width = `${glass.w * s}px`;
  crtEl.style.height = `${glass.h * s}px`;
  crt?.setRasterBox(rasterInGlass(machine));
  // The shader only re-reads the box on a render — repaint so a
  // machine switch while paused doesn't keep the old placement.
  requestPaint();
  if (backEl) {
    const hole = machine.hole;
    backEl.style.display = hole ? "block" : "none";
    if (hole) {
      // Monitor bezels hide the pad; thin aquarium glass uses no pad.
      const pad = machine.backplatePad ?? SCREENBACK_HOLE_PAD;
      backEl.style.left = `${ox + (hole.x - pad) * s}px`;
      backEl.style.top = `${oy + (hole.y - pad) * s}px`;
      backEl.style.width = `${(hole.w + pad * 2) * s}px`;
      backEl.style.height = `${(hole.h + pad * 2) * s}px`;
    }
  }
}

/** Zen desk fill: only the glass, the tank at the largest whole-number
 * device scale that fits the room (web/zenfill.ts), centered on the
 * black surround. The case art hides by CSS (body.zen #shell), so
 * the glass *is* the tank rect — the CRT raster box is the whole
 * glass and the tube effect still runs over it. */
function layoutZenFill(w: number, h: number, barH: number): void {
  const dpr = window.devicePixelRatio || 1;
  const s = zenFillScale(w, h, dpr);
  if (s <= 0) return;
  const bw = TANK.width * s, bh = TANK.height * s;
  // Center on the device grid too — a half-px offset unevenly clips
  // the raster's edge columns.
  screenEl.style.left = `${Math.round((w - bw) / 2 * dpr) / dpr}px`;
  screenEl.style.top = `${barH + Math.round((h - bh) / 2 * dpr) / dpr}px`;
  screenEl.style.width = `${bw}px`;
  screenEl.style.height = `${bh}px`;
  // Sub-1x can't be pixel-crisp anyway — a smooth downscale beats a
  // ragged pixelated one in a tiny window.
  canvas.style.imageRendering = s * dpr >= 1 ? "pixelated" : "auto";
  canvas.style.left = "0px";
  canvas.style.top = "0px";
  canvas.style.width = `${bw}px`;
  canvas.style.height = `${bh}px`;
  crtEl.style.left = "0px";
  crtEl.style.top = "0px";
  crtEl.style.width = `${bw}px`;
  crtEl.style.height = `${bh}px`;
  crt?.setRasterBox({ x: 0, y: 0, w: 1, h: 1 });
  if (backEl) backEl.style.display = "none";
  // The shader only re-reads the box on a render — repaint so entering
  // zen while paused doesn't keep the old placement.
  requestPaint();
}

// A machine switch must not swap the shell markup and layout in one
// task: the new case's PNGs haven't decoded yet, so the tank floats
// caseless for a frame or two — and assigning `machine` early would
// let layoutMachine() and the raster geometry read the new case while
// the old art still shows. The art decodes off-DOM first; the model
// and both SVG layers then commit together, once, and a second switch
// supersedes a pending one (the token proves it).
let machineSwap = 0;

function commitMachine(m: Machine): void {
  // A new case is a new tube: ring the degauss coil like a monitor
  // waking up — inside the commit, so a cancelled case never cues it.
  // The first paint passes the stored machine (same id), so this only
  // fires on an actual swap.
  if (m.id !== machine.id && crtOn) degaussTube();
  machine = m;
  shellEl.setAttribute("viewBox", `0 0 ${m.vbW} ${m.vbH}`);
  shellEl.innerHTML = shellMarkup(m);
  rearShellEl.setAttribute("viewBox", `0 0 ${m.vbW} ${m.vbH}`);
  rearShellEl.innerHTML = backgroundMarkup(m);
  layoutMachine();
  savePreference(MACHINE_KEY, m.id);
  // native geometry and the picker now describe the committed art
  postState();
}

function applyMachine(m: Machine): void {
  const token = ++machineSwap;
  // Images only: a vector shell (none currently) has nothing to decode,
  // so its commit lands a microtask later rather than never.
  const wait = [m.image, m.rearImage]
    .filter((u): u is string => !!u)
    .map((u) => {
      const img = new Image();
      const decoded = decodeImage(img);
      img.src = u;
      return decoded;
    });
  void Promise.all(wait).then(() => {
    if (token !== machineSwap) return; // a newer switch superseded this
    commitMachine(m);
  });
}
window.addEventListener("resize", layoutMachine);
// A display's scale can change without a resize event — dragging the
// window between a Retina and a non-Retina display with the same CSS
// size, or a zoom that keeps it — and layoutMachine snapshots
// devicePixelRatio into the raster's integer snap. Re-run it when the
// ratio changes so the pixel art stays on the device grid.
watchDevicePixelRatio(() => layoutMachine());
// The window resize event fires before the machine element's box has
// finished updating — layoutMachine would read mid-transition
// clientWidth/Height and compute a stale layout that stays wrong
// until the next resize. The ResizeObserver fires after the box has
// actually changed, so the layout reads settled dimensions. Measured
// on origin/main: resizing 1000x760 -> 340x330 left the shell at
// 295px (computed from clientHeight 315 mid-transition) instead of
// 310px (330 - 20px menubar); a second resize event fixed it.
watchElementSize(machineEl, layoutMachine);

// The first case commits synchronously: the shell must exist by the
// page's load event (the native app reads it at didFinish), and the
// decode staging that keeps a mid-session swap atomic has nothing to
// protect before any case is on screen.
commitMachine(machine);
// The machine art is pointer-events:none — a press anywhere that
// isn't the tank or real UI means a grab on the case → window drag.
document.addEventListener("pointerdown", (e) => {
  // A click on the case skips the boot — it must not fall through
  // into the window-drag path below.
  if (bootT0 !== null) { skipBoot(); return; }
  // Native performDrag loops on real mouse state — a synthesized
  // leftMouseDown from a touch tap has none and could hang it.
  if (e.button !== 0 || e.pointerType !== "mouse") return;
  if (!(e.target instanceof Element) || e.target.closest(
      "#screen, .ov, .osm-menu, #opentrigger, button, a, input, textarea,"
      + " select, label, [contenteditable]"))
    return;
  e.preventDefault();
  document.body.classList.add("grabbing");
  bus.post({ op: "dragWindow" }); // native shell → performDrag
});
// Nothing on the page is dragged the HTML way. WebKitGTK would start
// dragging the image under a case press, and its drag and the shell's
// window move answer the same press: whichever reaches the compositor
// first gets the pointer, so the window could stay put.
document.addEventListener("dragstart", (e) => e.preventDefault());
// The case grab is :active's job done in JS: a native performDrag
// loops on real mouse state and the page may never see the pointerup,
// so every plausible release signal clears the class.
const endGrab = (): void => document.body.classList.remove("grabbing");
window.addEventListener("pointerup", endGrab);
window.addEventListener("pointercancel", endGrab);
window.addEventListener("blur", endGrab);
// A native modal drag can bounce focus on its way out.
window.addEventListener("focus", endGrab);
document.addEventListener("pointermove", (e) => {
  if (!e.buttons) endGrab(); // drag ended while the OS owned the mouse
});
// Seed clients + the native aspect before the first save/heartbeat —
// a launch with no open windows otherwise waits for the 10s save.
postState();

// Native-menu / keyboard entry points (macos/Finsical.swift calls these).
/** A pinch of pellets, one per hungry fish, scattered around a random
 * spot on the surface and raining in over a moment: repeated feeds
 * neither stack into one sinking column nor always pile up in the
 * middle. Each pellet splashes where it goes in. */
function feedFish(): void {
  // The click and key paths already check, but Tank ▸ Feed Fish can
  // arrive while a modal alert is up — don't drop food behind its scrim.
  if (alertOpen()) return;
  // pellets only sink in tick(); fed now they'd hang
  if (paused) { say("The tank is paused."); return; }
  // Bare F is a real user gesture, but Tank ▸ Feed Fish arrives via
  // evaluateJavaScript with no user activation — without unlock() the
  // context stays suspended until the first tank click.
  audio.unlock();
  const x = 30 + Math.random() * (TANK.width - 60);
  const hungry = sim.fish.filter(
    (f) => f.state !== "dead" && f.hunger > HUNGER_SEEK).length;
  const room = feedRoom(sim.uneatenCount());
  // The cap refuses a pellet with a bare blip where it would have
  // landed — whether it's refused now or at drop time.
  const blip = (bx: number): void => {
    splashAt(bx, FOOD_ENTRY_Y, PUSH.pellet);
    requestPaint();
  };
  if (room <= 0) {
    // The tank's already full of uneaten food — no pellets, no shake.
    blip(x);
    noteFoodRefused();
    say("The fish still have uneaten food.");
    return;
  }
  for (const p of feedPinch(Math.random, Math.min(hungry, room))) {
    setTimeout(() => {
      if (paused) return; // paused since the pinch was scattered
      if (alertOpen()) return; // the modal owns a pinch still falling
      // Re-check at drop time: a second click fills the tank while a
      // first pinch is still falling.
      if (feedRoom(sim.uneatenCount()) <= 0) {
        blip(x + p.dx);
        noteFoodRefused();
        return;
      }
      const pellet = sim.dropFood(x + p.dx);
      if (!pellet) { noteFoodRefused(); return; }
      splashAt(pellet.x, pellet.y, PUSH.pellet);
      requestPaint();
    }, p.delay);
  }
  say("Food dropped.");
  audio.feed(panFor(x, TANK.width));
  requestPaint();
}
/** Switch the feeder and return whether it is now on, so the native
 *  menus' checkmark is right before the next state push. */
function toggleAutoFeed(): boolean {
  audio.unlock(); // Tank ▸ Auto-Feed can be the first gesture
  autoFeed = !autoFeed;
  savePreference(AUTOFEED_KEY, autoFeed ? "1" : "0");
  postState();
  say(autoFeed ? "Auto-feeder on." : "Auto-feeder off.");
  return autoFeed;
}
/** The shell's Export Tank write failed: say so to the owner, who is
 *  looking at the tank, not at the console where the shell logged it. */
function saveFailed(reason: string): void {
  showAlert({ icon: "caution",
              text: "The tank couldn't be saved to that file" +
                    (reason ? " — " + reason : "."),
              buttons: [{ title: "OK", default: true, cancel: true }] });
}
function feederDrop(): void {
  // Look before it feeds: no pellets while food still lies on the
  // gravel, none when nobody would eat, and a portion for the fish
  // that do — a lone pellet a sated fish never touches only rots and
  // fouls the smallest tanks.
  const hungry = sim.fish.filter((f) =>
    f.state !== "dead" && f.hunger > HUNGER_SEEK &&
    sim.waterQuality > QUALITY_SEEK).length;
  const pinch = feederPinch(Math.random, hungry, sim.uneatenCount());
  if (!pinch.length) return;
  const x = 30 + Math.random() * (TANK.width - 60);
  for (const p of pinch) {
    if (sim.uneatenCount() >= AUTOFEED_MAX_FOOD) break; // cap, not just a gate
    const pellet = sim.dropFood(x + p.dx);
    if (!pellet) break; // a racer refilled the tank past MAX_UNEATEN
    splashAt(pellet.x, pellet.y, PUSH.pellet);
  }
  audio.feederChime();
}
/** Lamp switch: off holds the tank at night, on hands it back to the
 * Lighting mode. Persisted with the lighting settings. */
function toggleLights(): boolean {
  audio.unlock(); // Tank > Lamp On can be the first gesture
  applyLighting({ lamp: !lighting.lamp });
  say(lighting.lamp ? "Lamp on." : "Lamp off.");
  // The native menu's checkmark reads the reply, so it is right at once.
  return lighting.lamp;
}
// A souvenir PNG of the live tank. The default captures the 2D canvas
// at 2x, nearest-neighbor so the pixels stay crisp. When Preferences >
// Monitor > "CRT effect in pictures" is on and the tube is running, the
// capture comes from the CRT canvas instead — the tank as seen through
// the tube, at the glass's device resolution.
function takePicture(): void {
  const d = new Date();
  const clean = needsCleanPicture({
    paused,
    torchLit,
    bootActive: bootT0 !== null,
    focusActive: focusId !== null,
    laserActive: laser !== null,
    arrangeActive: arranging,
  });
  const useCrt = pictureSource(crtPicture, crtOn,
                               crt?.usable === true) === "tube";
  const out = document.createElement("canvas");
  const c = out.getContext("2d")!;
  if (useCrt) {
    // Repaint without screen-only overlays, push through the shader,
    // and copy the WebGL canvas in the same task — without
    // preserveDrawingBuffer the drawing buffer is only valid until the
    // task ends. Then restore the screen scene and re-render the tube
    // so nothing flickers. The copy is 1:1, so no smoothing flag.
    if (clean) render(d, "picture");
    crt!.render();
    out.width = crtEl.width;
    out.height = crtEl.height;
    c.drawImage(crtEl, 0, 0);
    if (clean) render(d);
    crt!.render();
  } else {
    out.width = TANK.width * 2;
    out.height = TANK.height * 2;
    // Sizing the canvas resets the context's drawing state, so the
    // nearest-neighbor flag is set after it, as the clean path always
    // has — setting it before the resize would silently smooth the 2x
    // upscale.
    c.imageSmoothingEnabled = false;
    // Repaint without screen-only overlays for the shot, then put them
    // back. Both renders run inside this task, so nothing flickers.
    if (clean) render(d, "picture");
    c.drawImage(canvas, 0, 0, out.width, out.height);
    if (clean) render(d);
  }
  const pad = (n: number): string => String(n).padStart(2, "0");
  const name = `finsical-${d.getFullYear()}${pad(d.getMonth() + 1)}` +
    `${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}` +
    `${pad(d.getSeconds())}.png`;
  // A detached anchor's click() is ignored by some browsers — append
  // it for the click, then remove.
  const save = (href: string, cleanup: HrefCleanup = "keep"): void =>
    downloadAnchor(href, name, cleanup);
  const saveBlob = (blob: Blob | null): void => {
    if (!blob) { save(out.toDataURL("image/png")); return; }
    // WKWebView ignores <a download> entirely — hand the PNG bytes to
    // the shell, which answers with a real NSSavePanel.
    if (inNativeShell()) {
      const r = new FileReader();
      r.onload = () => {
        const url = typeof r.result === "string" ? r.result : "";
        bus.post({ op: "savePicture", name,
                   png: url.slice(url.indexOf(",") + 1) });
      };
      // Without this the picture just vanishes — try the anchor as a
      // last resort (ignored by WKWebView, harmless elsewhere).
      r.onerror = () => {
        console.warn("takePicture: FileReader failed:", r.error);
        save(URL.createObjectURL(blob), "revoke");
      };
      r.readAsDataURL(blob);
      return;
    }
    save(URL.createObjectURL(blob), "revoke");
  };
  // toBlob encodes off the critical path where supported; toDataURL
  // (synchronous on the main thread) is the fallback.
  if (typeof out.toBlob === "function") out.toBlob(saveBlob, "image/png");
  else save(out.toDataURL("image/png"));
}
// ---- keeping the tank --------------------------------------------------
// The water change, filter, heater, medicine and speed controls live in
// Tank Stats (web/stats.ts); Tank ▸ Change Water repeats the last change
// set there. Fresh tap water carries chlorine and, at another
// temperature, shocks the fish, as in the original.
function changeWater(cfg: Partial<WaterChange> = {}): void {
  audio.unlock(); // Tank ▸ Change Water can be the first gesture
  runLife(); // settle the tank up to now before the fresh water goes in
  const f = typeof cfg.fraction === "number" && Number.isFinite(cfg.fraction)
    ? Math.min(0.9, Math.max(0.01, cfg.fraction)) : waterChangeCfg.fraction;
  const t = typeof cfg.temp === "number" && Number.isFinite(cfg.temp)
    ? Math.min(36, Math.max(16, cfg.temp)) : waterChangeCfg.temp;
  waterChangeCfg = { fraction: f, temp: t };
  savePreference(CHANGE_KEY, JSON.stringify(waterChangeCfg));
  sim.changeWater(f, t);
  collectEvents();
  recordMilestone(`Changed ${Math.round(f * 100)}% of the water at ` +
                  `${t.toFixed(1)} °C`);
  audio.changeWater();
  requestPaint(); // the murk clears at once, even while paused
  saveTank(); // persists + pushes fresh state to open panels
  say("Water changed.");
}
function cleanFilter(): void {
  runLife();
  sim.aquarium.cleanFilter();
  saveTank();
}
function setHeater(t: unknown): void {
  if (typeof t !== "number") return;
  runLife();
  sim.aquarium.setHeaterTarget(t);
  saveTank();
}
function addMedicine(id: unknown, ml: unknown): void {
  if (typeof id !== "number" || typeof ml !== "number") return;
  runLife();
  const amount = Math.min(10000, ml);
  if (sim.aquarium.addMedicine(id, amount)) {
    audio.unlock();
    audio.feed();
    const name = MEDICINES.find((m) => m.id === id)?.name;
    if (name) recordMilestone(`Added ${Math.round(amount)} ml of ${name}`);
    saveTank();
  }
}
function setSimSpeed(v: unknown): void {
  if (typeof v !== "number") return;
  runLife(); // time so far runs at the old speed, as in the original
  sim.aquarium.setSpeed(v);
  saveTank();
}
// Zen mode: the tank alone — menu bar, fish tips and the add-ons
// trigger all hide. The sim, the lamp and the bubbler keep running;
// it's the relaxation toy with every piece of chrome gone.
/** The pointer rests while the desk picture sits: after this long
 * without movement the cursor hides (body.zen-idle), and any move or
 * tap brings it straight back — the picture must not keep a cursor
 * artifact, but the owner must never lose the pointer. */
const ZEN_IDLE_MS = 2500;
let zenIdleTimer: number | undefined;
function zenPointerActive(): void {
  if (!zen) return;
  document.body.classList.remove("zen-idle");
  clearTimeout(zenIdleTimer);
  zenIdleTimer = window.setTimeout(() => {
    if (zen) document.body.classList.add("zen-idle");
  }, ZEN_IDLE_MS);
}
function setZen(on: boolean): boolean {
  const was = zen;
  zen = on;
  document.body.classList.toggle("zen", on);
  if (on) {
    closeInfo(); // the card is chrome too
    fishTip.style.display = "none";
    zenPointerActive(); // cursor visible at first, then it rests
  } else {
    clearTimeout(zenIdleTimer);
    document.body.classList.remove("zen-idle");
  }
  // Zen hides the menu bar — the case reclaims its 20 px (or pays it
  // back on exit).
  layoutMachine();
  requestPaint();
  if (zen !== was) {
    postState(0);
    say(zen ? "Zen mode on. Press Z or Escape to leave."
            : "Zen mode off.");
  }
  return zen; // like togglePause: the native menu retitles at once
}
// Any movement or tap over the page is activity: the cursor comes
// back and the idle clock restarts. Registered once; no-ops outside
// zen (zenPointerActive returns early).
window.addEventListener("pointermove", zenPointerActive);
window.addEventListener("pointerdown", zenPointerActive);
// Touch devices have no Escape or menu bar: a double-tap on the water
// leaves zen. Single taps still feed and tap the glass — zen is a
// view mode, not a lock.
for (const el of tankSurfaces) {
  el.addEventListener("dblclick", () => { if (zen) setZen(false); });
}
// Chrome that opens on top of zen leaves it — the menu bar comes back
// with the panel rather than the panel floating chrome-less.
function openImport(): void {
  if (zen) setZen(false);
  importPanel.open();
}
// Only what the native menu actually calls — Swift's Import Add-ons
// opens its own window, and Auto Feed, Degauss and Zen have no menu
// item to reach them through here. The type documents the bridge shape
// for this side only: Swift's evaluateJavaScript strings are untyped,
// so keep the member list in sync by hand.
const finsicalBridge = {
  feedFish, changeWater, toggleLights, takePicture,
  exportTank, importTank,
  undoBackdrop: () => { void undoPhotoBackdrop(); },
  // Returns the new flag, like togglePause.
  toggleAutoFeed,
  // The shell reports a failed Export Tank write here.
  saveFailed,
  // Menu clicks land here via evaluateJavaScript — not always a
  // user activation, but unlock() is harmless if resume is blocked.
  // The toggles return their new flag, so the native menu's checkmark is
  // right at once instead of waiting for the next state push.
  toggleCrt: (): boolean => { audio.unlock(); setCrt(!crtOn); return crtOn; },
  toggleMute,
  // Returns the new flag, so the native menu retitles at once.
  togglePause: () => setPaused(!paused),
  toggleNames: () => setNames(!namesOn),
  toggleArrange: () => setArrange(!arranging),
  // Save now, on quit. Both native shells call this: the macOS shell
  // from applicationShouldTerminate (WKWebView teardown never fires
  // pagehide, so a quit would drop the tank's state since the last
  // interval save) and the Linux shell's quit, whose wait on this
  // call's reply is the only sure ordering — a hidden window's
  // visibilitychange save is a queued task that a bare script's reply
  // can beat. saveTank writes synchronous localStorage and returns
  // whether the write landed, so the reply tells the shell the save is
  // on disk (false = full or blocked store).
  save: saveTank,
  // Tank ▸ Revert to…: opens its autosave sheet over the tank window.
  // The native menus call this so the item exists there too.
  revertTank,
};
type FinsicalBridge = typeof finsicalBridge;
declare global {
  interface Window { finsical?: FinsicalBridge; }
}
window.finsical = finsicalBridge;

// Keyboard entry point — the native Tank menu (⌘I / Ctrl+I) is the primary
// path. Touch fallback: hover-less devices have no keyboard or native menu.
// Re-evaluate on change so convertibles adapt when their input mode flips.
const hoverNone = window.matchMedia("(hover: none)");
const syncTrigger = (show: boolean): void => {
  document.getElementById("opentrigger")?.remove();
  if (!show) return;
  // A 20px Osmium push button is too small for a finger: a transparent
  // margin around it takes taps too (44px tall in all).
  const hit = document.createElement("div");
  hit.id = "opentrigger";
  hit.addEventListener("click", (e) => {
    if (e.target === hit) openImport();
  });
  const trigger = document.createElement("button");
  trigger.className = "osm-button";
  trigger.textContent = "Add-ons\u2026";
  hit.appendChild(trigger);
  document.body.appendChild(hit);
  pushButton(trigger, () => openImport());
};
syncTrigger(hoverNone.matches);
hoverNone.addEventListener("change", (e) => syncTrigger(e.matches));
window.addEventListener("keydown", (e) => {
  // Any key is a user gesture for WebAudio — unlock before the F/C
  // handlers so the first keyboard action also starts ambient sound.
  audio.unlock();
  if (bootT0 !== null) { skipBoot(); return; } // a key skips the boot
  const k = e.key.toLowerCase();
  // One Escape closes one thing: the card claims it first, then
  // arranging (a piece in hand goes back before the mode ends), then
  // Zen mode, and a key another window already handled leaves all alone.
  if (k === "escape" && infoCard && !e.defaultPrevented && !alertOpen()) {
    closeInfo();
    e.preventDefault();
    return;
  }
  if (k === "escape" && arranging && !e.defaultPrevented && !alertOpen()) {
    if (arrangeDrag) endArrangeDrag(false);
    else setArrange(false);
    e.preventDefault();
    return;
  }
  if (k === "escape" && zen && !e.defaultPrevented && !alertOpen()) {
    setZen(false);
    e.preventDefault();
    return;
  }
  // Bare keys stand down while a menu, the add-on window or a modal
  // alert owns them.
  const bare = !e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat &&
    !importPanel.isOpen && !menuOpen() && !docOpen() && !alertOpen();
  if ((e.metaKey || e.ctrlKey) && k === "i" && !inNativeShell() &&
      !alertOpen()) {
    // The app's Tank menu owns Cmd-I and opens the Import Add-ons
    // window; the overlay would squeeze into the tank.
    openImport(); e.preventDefault();
  } else if (bare && k === "f") {
    feedFish(); // bare F: Cmd-F is Find in browsers; the native menu owns ⌘F
  } else if (bare && k === "c") {
    setCrt(!crtOn); // bare C: ⌘C is Copy via the Edit menu
  } else if (bare && k === "l") {
    toggleLights(); // bare L: the lamp; ⌘L belongs to the native menu
  } else if (bare && k === "m") {
    toggleMute(); // bare M: ⌘M is Minimize
  } else if (bare && k === "d") {
    degaussTube(); // bare D: ⌘D is Bookmark in browsers
  } else if (bare && k === "p") {
    setPaused(!paused); // bare P: ⌘P is Print; the app's menu owns it
  } else if (bare && k === "n") {
    setNames(!namesOn); // bare N: ⌘N is New
  } else if (bare && k === "z") {
    setZen(!zen); // bare Z: ⌘Z is Undo via the Edit menu
  } else if (bare && k === "j") {
    setLaser(!laserOn); // bare J: shine the laser-pointer toy
  } else if (bare && k === "i") {
    // Bare I: Get Info without a mouse — Alt-click's keyboard twin.
    // Cmd-I above is Import Add-ons; the bare key walks the tank.
    cycleInfo();
  } else if (bare && k === "s" && !inNativeShell()) {
    // Browser-only — the app opens stats.html via Tank ▸ Tank Stats.
    // Reuse without re-navigating: a reload would wipe the 90 s trend
    // window stats.ts keeps for the arrows.
    openClientWindow("stats");
  } else if (bare && k === "t") {
    readThermometer(); // bare T: the strip's reading, out loud
  }
});

// The browser shell gets a Mac OS 8 menu bar of its own — the native
// app has its real menu. Its windows (Preferences, Tank Overview, Tank
// Stats) talk back over the BroadcastChannel bus, and About/Shortcuts
// are little in-page documents.
mountTankMenuBar({
  feed: feedFish,
  changeWater,
  toggleAutoFeed,
  importAddons: openImport,
  takePicture,
  exportTank,
  importTank,
  revertTank,
  toggleCrt: () => setCrt(!crtOn),
  degauss: degaussTube,
  toggleLamp: toggleLights,
  toggleMute,
  togglePause: () => { setPaused(!paused); },
  toggleNames: () => { setNames(!namesOn); },
  toggleZen: () => setZen(!zen),
  cleanUp: () => { sim.cleanUp(); requestPaint(); },
  toggleArrange: () => { setArrange(!arranging); },
  toggleScold: () => {
    scoldOn = !scoldOn;
    // Drop the in-flight tally too, so a spree can't span the toggle:
    // taps counted before "off" would otherwise complete the moment
    // the sign comes back on inside the 8 s window.
    if (!scoldOn) glassTaps = [];
    savePreference(SCOLD_KEY, scoldOn ? "on" : "off");
  },
  toggleHints: () => {
    hintsOn = !hintsOn;
    savePreference(HINTS_KEY, hintsOn ? "on" : "off");
  },
  toggleBoot: () => {
    bootEnabled = !bootEnabled;
    savePreference(BOOT_KEY, bootEnabled ? "on" : "off");
  },
  undoBackdrop: () => { void undoPhotoBackdrop(); },
  state: () => ({ autoFeed, crtUsable: crt?.usable ?? false, crtOn,
                  lampOn: lighting.lamp, muted: soundCfg.muted, paused,
                  zen, scoldOn, hintsOn, bootOn: bootEnabled,
                  names: namesOn, arrange: arranging,
                  autosaves: readAutosaves(saveStore).length,

                  hasOldBackdrop: photoUndoReady() }),
});
// The bar may have mounted after the first layout — place the case
// below it now rather than waiting for a resize.
layoutMachine();

// web/pack/ is gitignored and no build ships one, so a missing
// manifest means no bundled pack, not a failure worth a warning.
class NoBundledPack extends Error {}
const packFetch = async (p: string): Promise<Uint8Array> => {
  const r = await fetch(`pack/${p}`);
  if (r.status === 404 && p === "manifest.json") throw new NoBundledPack();
  if (!r.ok) throw new Error(`${p}: ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
};
// Add-ons the launch-time restore couldn't fetch — retried in the
// background by retryRestores once the chain settles.
let restoreFailed: Importable[] = [];
/** Restore dropped .azpack folders from their stored zip blobs. Each
 *  local: URL in installedAddons that ends in .azpack was a folder drop;
 *  the zip is unpacked and loaded like a fresh drop. A damaged or
 *  missing blob is skipped, so it can't take down the rest of the
 *  launch, and named in one alert: its fish are still there, but swim
 *  as stand-ins until the folder is dropped again. */
async function restoreStoredAzpacks(): Promise<void> {
  const lost: string[] = [];
  for (const it of installedAddons) {
    if (!isLocalPack(it.url) || !it.url.endsWith(".azpack")) continue;
    try {
      const blob = await packGet(it.url);
      if (!blob) {
        console.warn(`stored azpack ${it.url}: no blob, skipped`);
        lost.push(it.inner);
        continue;
      }
      const files = unzipFiles(blob);
      const read = readUnzipped(files);
      const pack = await loadAzpack(read);
      bindFolderSheet(usePack(pack, read), it.inner, it.url);
      const imgs: IndexedImage[] = [];
      for (const c of pack.manifest.chunks) {
        if (!c.image) continue;
        try { imgs.push(await decodeIndexedPng(await read(c.image))); }
        catch { /* keep going without that image */ }
      }
      pickBackdrop(imgs, it.url, false);
      console.info(`stored azpack restored: ${it.url}`);
    } catch (e) {
      console.warn(`stored azpack ${it.url} damaged, skipped:`, e);
      lost.push(it.inner);
    }
  }
  // A view-only tab shows the owner's tank; the owner says it once.
  if (lost.length && claim.owned)
    showAlert({ icon: "caution",
      text: `Finsical can't read the stored copy of ${lost.join(", ")}. ` +
        "The fish stay, but without their pictures. Drop the folder " +
        "again to bring the pictures back.",
      buttons: [{ title: "OK", default: true, cancel: true }] });
}
// Sound records the launch restored from storage (dropped files and
// installed sound add-ons alike).
let storedSounds = 0;
// The welcome or its retry, decided from the tank as loaded.
const offer = launchOffer(pristine);
void (async () => {
  const pack = await loadAzpack(packFetch);
  const idx = usePack(pack, packFetch);
  if (idx >= 0) sheetBySpecies.set(pack.manifest.tag, idx);
  const imgs: IndexedImage[] = [];
  for (const c of pack.manifest.chunks) {
    if (!c.image) continue;
    try { imgs.push(await decodeIndexedPng(await packFetch(c.image))); }
    catch { /* keep going without that image */ }
  }
  pickBackdrop(imgs, "", false);
})()
  .catch((e) => {
    if (e instanceof NoBundledPack) console.info("no bundled pack in pack/");
    else console.warn("azpack load failed; using placeholder fish:", e);
  })
  // Saved add-ons re-import after the bundled pack; once they've landed,
  // rebind saved fish to their species' actual sheet slot and heal
  // pre-spawning rosters that never gained their fish. Stored .azpack
  // folders are restored by restoreStoredAzpacks above — importAddon
  // can't decode their zip blobs, so they are filtered out here.
  .then(() => restoreStoredAzpacks())
  .then(() => importPanel.restore(
    [...installedAddons].filter((a) =>
      a.url !== PHOTO_STORE_KEY &&
      !(isLocalPack(a.url) && a.url.endsWith(".azpack"))),
    stillListed))
  .then((failed) => restorePhotoBackdrop().then(() => failed))
  .then((failed) => {
    restoreFailed = failed;
    // The user's chosen scenery wins over install-recency — applied
    // once every pack has had its restore chance, before the tank
    // shows. A pack that failed to restore leaves the newest pack's
    // art up, until a retry.
    applySceneryChoice();
    // The parade holds a beat after the last add-on settles (boot.ts).
    if (bootT0 !== null) bootDoneAt = performance.now() - bootT0;
  })
  // Imported 'snd ' sets persist — restore them so dropped sounds
  // survive relaunch even when no pack in use carries audio. Best
  // effort: a restore failure must not skip the fish roster healing.
  .then(() => sndsGet().catch((e) => {
    console.warn("snd restore failed:", e); return null;
  }))
  .then((recs) => {
    storedSounds = recs?.length ?? 0;
    return storedSounds ? audio.addWavs(recs!).catch((e) =>
      console.warn("snd decode failed:", e)) : undefined;
  })
  .then(() => {
    // The saved sounds are back: the bubbling starts, and the opening
    // sound plays now or on the first click.
    audio.open();
    remapSheetIdx(); reconcileFish();
    // An offer still due brings the sounds with the rest. A view-only
    // tab installs nothing: its writes (welcome state, starter sounds)
    // would land in the owner tab's origin without ever being saved here.
    if (claim.owned)
      backfillStarterSounds({
        welcomePending: offer !== null,
        hasSounds: storedSounds > 0 ||
          installedAddons.some((a) => a.section === "sounds"),
        install: (it) => installAddon(it, false),
      }).catch((e) => console.warn("starter sounds skipped:", e));
  })
  // A step above throwing used to end the chain silently: the tank
  // came up missing art or fish, and the retry below — the whole
  // reason a pack that failed to restore is kept in restoreFailed —
  // never ran. Log it, repaint what did land, and retry regardless.
  .catch((e) => {
    console.warn("launch stopped before the tank was settled:", e);
    requestPaint();
  })
  .finally(() => {
    if (importNote !== null && claim.owned)
      showAlert({ icon: "note", text: importNote,
                  buttons: [{ title: "OK", default: true, cancel: true }] });
    try { retryRestores(restoreFailed); }
    catch (e) { console.warn("add-on restore retry failed to start:", e); }
    void sweepDroppedFiles();
  });

/** A dropped file no add-on owns is deleted at launch once it has sat
 * unused this long: a window drop the tank never took in (it quit
 * first) or a write a crash cut off from its record. Younger ones may
 * be a window drop still on its way. */
const ORPHAN_AGE_MS = 10 * 60_000;
async function sweepDroppedFiles(): Promise<void> {
  // A view-only tab's list isn't the saved one.
  if (!claim.owned) return;
  const now = Date.now();
  for (const { url, at } of await localPacks()) {
    if (now - at < ORPHAN_AGE_MS || droppedInFlight.has(url) ||
        installedAddons.some((a) => a.url === url)) continue;
    console.info(`deleting ${url}: no add-on owns it`);
    void packDelete(url).catch(() => {});
  }
}

// First launch: offer to stock the tank (web/welcome.ts). Accepting
// installs through the same path as the Import Add-ons window, and the
// stand-ins leave once a real fish is in; declining keeps them.
// Only the owning tab may offer: the welcome writes shared state
// (web/welcome.ts), and an answer here would stand in for the owner.
// The dialog itself is built later, from frame(), once the tank has
// painted a ticked frame — see welcomeGate below.
let welcomePending: StarterOffer | null =
  offer && claim.owned ? offer : null;
let welcomeTickedFrames = 0;
function removePlaceholders(): void {
  let gone = false;
  for (const id of placeholderIds) gone = sim.removeFish(id) || gone;
  placeholderIds.clear();
  if (gone) { sweepThumbs(); requestPaint(); saveTank(); }
}

// Drag an .azpack folder onto the window to import it.
async function walkEntry(ent: FileSystemEntry, prefix: string,
                         out: Map<string, File>): Promise<void> {
  if (ent.isFile) {
    const file = await new Promise<File>((res, rej) =>
      (ent as FileSystemFileEntry).file(res, rej));
    out.set(prefix + file.name, file);
  } else if (ent.isDirectory) {
    const rd = (ent as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((res, rej) =>
        rd.readEntries(res, rej));
      if (!batch.length) break;
      for (const e of batch) await walkEntry(e, `${prefix}${ent.name}/`, out);
    }
  }
}
// Drop cue: while files hover the window, the glass shows a dashed
// frame and a hint. dragenter/dragleave nest per element, so a depth
// counter — not the events alone — owns the class. A modal alert or
// document window stands down: nothing under it may act, so the cue
// must not promise a drop that will be ignored. A view-only tab
// stands down too — its drops land nowhere a save can record, so the
// cue must not promise one either.
const dropAllowed = (): boolean =>
  !alertOpen() && !docOpen() && claim.owned;
let dragDepth = 0;
const setDragging = (on: boolean): void => {
  document.body.classList.toggle("dragging", on);
};
window.addEventListener("dragenter", (e) => {
  if (!e.dataTransfer?.types.includes("Files")) return;
  if (++dragDepth === 1) setDragging(dropAllowed());
});
window.addEventListener("dragleave", (e) => {
  if (!e.dataTransfer?.types.includes("Files")) return;
  if (dragDepth > 0 && --dragDepth === 0) setDragging(false);
});
// Capture phase here too: a descendant that swallows dragover would
// keep dropEffect at "none" and the drop event would never fire.
// preventDefault() must stay so the drop still arrives (and is then
// ignored by the guarded handler); dropEffect says "none" under a
// modal so the cursor greys out.
window.addEventListener("dragover", (e) => {
  e.preventDefault();
  const allowed = dropAllowed();
  // Re-evaluate on every dragover: a modal may have opened (or
  // closed) since the drag began, and the cue must follow it either
  // way rather than promising a drop that will be refused.
  if (dragDepth > 0) setDragging(allowed);
  // dropEffect rides the shared DataTransfer for the whole drag, so a
  // "none" written under a modal outlives it — write both ways or a
  // drop the cue re-promised stays refused after the modal closes.
  if (e.dataTransfer)
    e.dataTransfer.dropEffect = allowed ? "copy" : "none";
}, true);
// Capture phase: a drop ends the drag without a leave event, and a
// descendant handler that stops propagation must not strand the cue —
// nor let the browser navigate away to the dropped file.
window.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  setDragging(false);
}, true);
// Right-click surfaces WebKit's generic menu (Reload etc.) — nothing
// in it applies to the tank, and the native window has no chrome.
// Editable fields keep their native Cut/Copy/Paste menu
// (web/contextmenu.ts).
window.addEventListener("contextmenu", swallowContextMenu);
// A drop has no panel to ack into — say what happened on the glass
// itself, the way the "Drop to add" cue speaks from the same place.
const dropMsg = document.createElement("div");
dropMsg.id = "dropmsg";
// A polite live region — the result reaches screen readers too.
dropMsg.setAttribute("role", "status");
dropMsg.hidden = true;
document.getElementById("screen")!.appendChild(dropMsg);
let dropMsgTimer: ReturnType<typeof setTimeout> | undefined;
/** Frames that still have to paint a chip message, so a hush can take
 *  them back. */
const dropMsgFrames = new Set<number>();
const nextFrame = (fn: () => void): void => {
  const id = requestAnimationFrame(() => { dropMsgFrames.delete(id); fn(); });
  dropMsgFrames.add(id);
};
/** Messages said but not painted yet. */
let dropMsgPending = 0;
/** Which edge of the glass the chip speaks from: the floor by default,
 * the top while the floor is what the reader is about to work on. */
type ChipEdge = "bottom" | "top";
function dropSay(text: string, edge: ChipEdge = "bottom"): void {
  dropMsg.classList.toggle("top", edge === "top");
  dropMsg.hidden = false;
  clearTimeout(dropMsgTimer);
  dropMsgTimer = setTimeout(() => {
    dropMsg.hidden = true;
    dropMsg.textContent = ""; // invisible, so stale text leaves the tree
  }, 4000);
  // A live region only announces a change — an identical repeat (two
  // bad drops in a row) needs a cleared frame between writes to speak.
  const write = () => {
    dropMsg.textContent = "";
    nextFrame(() => { dropMsg.textContent = text; dropMsgPending--; });
  };
  // A note said a moment ago has not been painted yet — a drop's
  // verdict, and the next drop's "Reading …" right behind it. Wait
  // two frames, so that one lands on the glass before this one
  // replaces it instead of being erased unseen.
  if (dropMsgPending > 0) nextFrame(() => nextFrame(write));
  else write();
  dropMsgPending++;
}
/** Take the chip down without a word: a drop that was abandoned says
 *  nothing, and neither does the note that said it was being read. */
function dropHush(): void {
  for (const id of dropMsgFrames) cancelAnimationFrame(id);
  dropMsgFrames.clear();
  dropMsgPending = 0;
  clearTimeout(dropMsgTimer);
  dropMsg.hidden = true;
  dropMsg.textContent = "";
}
/** The pack decode a drop is running right now, so Empty Tank can
 *  cancel it instead of letting it finish into a tank that no longer
 *  wants it (web/packworker.ts). */
let dropDecode: PackDecodeJob | null = null;
/** Drops run one at a time, in the order they arrived: a second drop
 *  waits for the first's reads and decodes instead of cancelling them
 *  and losing the first pack. Only Empty Tank cancels a decode
 *  (web/dropqueue.ts). */
const dropQueue = createDropQueue();

/** The tank's drop path, shared with the Import panel's "Choose
 * files…" button: folder entries plus the flat file list. Picked files
 * have no entries, so they take the flat-list fallback below.
 * `eventStamp` dedupes the storage-full alert per gesture.
 * Empty Tank before its turn or while it runs wins over the work. */
function importDroppedFiles(entries: FileSystemEntry[],
                            droppedFiles: File[],
                            eventStamp: number): Promise<void> {
  const epoch = tankEpoch;
  const wipes = photoWipes;
  return dropQueue(async () => {
    if (epoch !== tankEpoch) {
      console.warn("drop: the tank was emptied before the files were read");
      return;
    }
    // The window may have lost the tank while this drop waited in the
    // queue: say what the Import panel says instead of importing bytes
    // this copy cannot save.
    if (!claim.owned) {
      dropSay("This copy of the tank is view only.");
      return;
    }
    // While the files are read and decoded the chip says so; whatever
    // the drop says next replaces it.
    dropSay("Reading the dropped files…");
    const files = new Map<string, File>();
    for (const ent of entries) await walkEntry(ent, "", files);
    // Items that expose no filesystem entry (webkitGetAsEntry missing
    // or returning null, as for items a script created): fall back to
    // the flat file list. Single .fsh/.REZ/audio drops still import;
    // an .azpack folder needs its entries.
    if (!files.size && droppedFiles.length) {
      for (const f of droppedFiles) files.set(f.name, f);
      if (files.size)
        console.info("drop: no folder entries; importing the files alone");
    }
    if (!files.size) {
      console.warn("drop: nothing readable in the drop");
      dropHush();
      return;
    }
    // Strip a shared top-level folder so manifest.json sits at the root.
    const first = [...files.keys()][0] ?? "";
    let flat = new Map(files);
    let folder = "";
    if (!flat.has("manifest.json")) {
      const root = first.slice(0, first.indexOf("/") + 1);
      if (root && [...flat.keys()].every((p) => p.startsWith(root))) {
        flat = new Map([...flat].map(([p, f]) => [p.slice(root.length), f]));
        folder = root.slice(0, -1);
      }
    }
    const { files: prepared, imageNotes, imageAlerts, refusal } = await prepareDrop(flat);
    if (!claim.owned || epoch !== tankEpoch) return;
    if (refusal) {
      dropSay([refusal, ...imageNotes].join(" "));
      return;
    }
    flat = new Map(prepared);
    const readFile = async (p: string) => {
      const f = flat.get(p);
      if (!f) throw new Error(`pack file missing: ${p}`);
      return new Uint8Array(await f.arrayBuffer());
    };
    if (flat.has("manifest.json")) {
      const pack = await loadAzpack(readFile);
      // Store the folder as a single zip blob so it survives a restart.
      // A full store must never cost the tank's own save: the pack still
      // applies for this session, but the keeper is told it won't persist.
      const name = azpackName(folder, pack.manifest.names,
                              pack.manifest.tag);
      const allFiles = new Map<string, Uint8Array>();
      for (const [path, file] of flat)
        allFiles.set(path, new Uint8Array(await file.arrayBuffer()));
      const imgs: IndexedImage[] = [];
      for (const c of pack.manifest.chunks) {
        if (!c.image) continue;
        try { imgs.push(await decodeIndexedPng(await readFile(c.image))); }
        catch { /* keep going without that image */ }
      }
      const localUrl = azpackStorageKey(name, allFiles.get("manifest.json")!);
      const deletions = bytesDeleted.get(localUrl) ?? 0;
      if (!claim.owned || epoch !== tankEpoch) return;
      const stored = await packPut(localUrl, zipFiles(allFiles))
        .catch(() => null);
      // As for a dropped file: Empty Tank, or a Remove of the same pack,
      // wins over a drop that was still being stored. The next launch
      // sweeps the bytes. Nothing below waits, so neither can come
      // between the fish and their record.
      if (!claim.owned || epoch !== tankEpoch ||
          (bytesDeleted.get(localUrl) ?? 0) !== deletions) {
        console.warn(`drop: ${name}: taken away while it was stored`);
        dropHush();
        return;
      }
      const persisted = stored === true;
      const srcUrl = persisted ? localUrl : "";
      const idx = usePack(pack, readFile);
      if (persisted) bindFolderSheet(idx, name, localUrl);
      const spawn = spawnFromDrop(idx, name,
                                  persisted ? localUrl : undefined);
      pickBackdrop(imgs, srcUrl, true);
      if (persisted) {
        // What a drop shows becomes the choice, or an earlier choice
        // would come back at the next launch (handleImages).
        if (backdropSrc === localUrl) chooseScenery("backdrop", localUrl);
        if (gravelSrc === localUrl) chooseScenery("gravel", localUrl);
        const section = idx >= 0 ? "fish"
          : backdropByPack.has(localUrl) ? "backgrounds"
          : gravelByPack.has(localUrl) ? "gravel" : "sounds";
        recordInstall({ section, inner: name, url: localUrl });
      }
      dropSay(!persisted
        ? "Store is full — this add-on lasts for this session only."
        : azpackDropMessage({
            idx,
            spawned: spawn !== null,
            tag: name,
            hasSprites: pack.sheets.size > 0,
            hasImages: imgs.length > 0,
            hasSounds: (pack.manifest.sounds ?? []).length > 0,
            full: idx >= 0 ? fishRefusal("fish") : null,
          }));
      console.info(`azpack imported: ${flat.size} files` +
        (persisted ? ` (stored as ${localUrl})` : " (session only)"));
      return;
    }
    // Audio files (mp3/wav/…) and 'snd ' resource forks — a dropped
    // AQUAZONE .rsrc (or its .bin/.hqx/AppleDouble wrapping) or a plain
    // audio file decodes in-app and persists. Classic forks cap at
    // ~16MB, but .bin/.hqx wrappers inflate that (BinHex text is ~4/3),
    // so allow up to 32MB before skipping.
    const recs: { name: string; wav: Uint8Array }[] = [];
    // A real 'snd ' bank is ~25 records; a folder drop of MP3s is
    // bounded so it can't decode hundreds of files into the tank.
    // DROP_SOUNDS_MAX comes from web/dropcap.ts, shared with the
    // Import Add-ons window.
    // Pack files and pictures (BMP and PICT files, and resource forks
    // that carry pictures) are collected here and decoded in the pass
    // below. The head covers a PICT file's 512-byte header.
    // F-42: PNG/JPEG/GIF photos are collected separately for the
    // photo-backdrop path (web/photo.ts).
    const packFiles: [string, File][] = [];
    const photoFiles: [string, File][] = [];
    let sndSkipped = 0;
    for (const [name, file] of flat) {
      const head = new Uint8Array(await file.slice(0, 0x210).arrayBuffer());
      if (isPhoto(head)) {
        photoFiles.push([name, file]);
        continue;
      }
      if (isPack(head) || isBmp(head) || isPict(head)) {
        packFiles.push([name, file]);
        continue;
      }
      if (file.size > 32 * 1024 * 1024) {
        console.warn("snd skip (too large):", name);
        continue;
      }
      const whole = new Uint8Array(await file.arrayBuffer());
      // A fork can carry pictures and sounds. Its pictures become a
      // scenery add-on in the pass below, and its sounds still import
      // here, as dropped sounds always do: into the bank, not the
      // add-on, which keeps one kind of content.
      if (hasMacPictures(whole)) packFiles.push([name, file]);
      if (recs.length >= DROP_SOUNDS_MAX) { sndSkipped++; continue; }
      const got = fileSoundRecords(name, whole);
      if (!got.length) continue;
      recs.push(...got);
      console.info(`${name}: ${got.length} sounds imported`);
    }
    if (sndSkipped)
      console.warn(`drop: ${sndSkipped} files skipped — ` +
                   `${DROP_SOUNDS_MAX} sounds per drop is plenty`);
    const notes: string[] = [];
    // A bad audio file mustn't abort the raw-pack pass below.
    if (recs.length) {
      const ok = await handleSounds(recs)
        .then(() => true)
        .catch((e) => { console.warn("sound import failed:", e);
                        return false; });
      if (ok)
        notes.push(`Added ${recs.length} ` +
                   `sound${recs.length === 1 ? "" : "s"}.`);
      else notes.push("Couldn't save the sounds.");
    }
    // Not an .azpack folder — every dropped pack file imports, not
    // just the first. One file at a time (web/drop.ts decodes each):
    // an unreadable file costs only itself, and a folder drop never
    // holds every pack's bytes at once. Sections come from the
    // extension like remote installs' collections: a .fsh fish adds
    // no scenery, so its catalog art can't take the backdrop. A BMP
    // or a PICT is your own picture for the backdrop, as in AquaZone;
    // a Mac gravel's fork brings its strip.
    let imported = 0;
    let badPictures = 0;
    // Work the tank no longer wants: a decode Empty Tank cancelled, or
    // a pack the tank was emptied under. Neither is a bad file.
    let abandoned = 0;
    let packName = "";
    for (const [name, file] of packFiles) {
      let data: Uint8Array;
      try { data = new Uint8Array(await file.arrayBuffer()); }
      catch (e) {
        console.warn(`drop: skipping unreadable ${name}:`, e);
        continue;
      }
      // Decode off the tank's thread when the shell allows a worker,
      // sliced on it otherwise — a big pack must not freeze the fish.
      const job = decodePackOffThread(name, data);
      dropDecode = job;
      let p;
      try { p = await job.promise; }
      catch (err) {
        if (err instanceof PackDecodeCancelled) { abandoned++; continue; }
        throw err;
      } finally {
        if (dropDecode === job) dropDecode = null;
      }
      if (!claim.owned || epoch !== tankEpoch) return;
      if (!p && isRefusedPicture(data)) {
        console.warn(`drop: ${name}: not a picture the tank can use ` +
          `(a PICT or 256-color BMP of at least ` +
          `${BACKDROP_MIN.w} x ${BACKDROP_MIN.h}, or a gravel strip)`);
        badPictures++;
        continue;
      }
      // A fork's sounds were taken in the first pass.
      if (!p && !isPack(data)) continue;
      if (!p) {
        // No art: it may be the game's sound bank (AZ_WAVES.REZ). Its
        // records persist like any dropped sound; the pack isn't kept.
        const bank = fileSoundRecords(name, data);
        if (!bank.length) continue;
        try {
          await handleSounds(bank);
          imported++;
          console.info(`${name}: ${bank.length} sounds imported`);
        } catch (e) {
          console.warn("sound import failed:", e);
        }
        continue;
      }
      // A dropped pack has no home URL — mint a local: identity so the
      // bytes persist (the only copy lives in IndexedDB) and the pack
      // restores next launch like an installed add-on. Same-named
      // drops reuse the record and overwrite the stored bytes.
      const url = `${LOCAL_PREFIX}${name}`;
      if (url === PHOTO_STORE_KEY) {
        notes.push("Rename this file before dropping it. This name is reserved for photos.");
        continue;
      }
      // A full tank takes no new fish, and a plant dropped again takes
      // no copy past its cap: say so rather than store and record a
      // pack that adds nothing.
      const refusal = p.sheets.size ? fishRefusal("fish")
        : decorRefusal(decors, { section: p.section, url });
      if (refusal) {
        console.warn(`drop: ${name}: ${refusal}`);
        if (!notes.includes(refusal)) notes.push(refusal);
        continue;
      }
      // Await the write: a quota/private-mode failure should be logged
      // now, not discovered as a missing pack on next launch. The
      // catch is belt-and-braces: packPut's contract is never-fail,
      // but a rejection here would skip the remaining files.
      const deletions = bytesDeleted.get(url) ?? 0;
      if (!claim.owned || epoch !== tankEpoch) return;
      const stored = await packPut(url, data).catch((err) => {
        console.warn(`drop: ${name} packPut rejected`, err);
        return null;
      });
      // A Remove of an earlier drop under this name, landing while the
      // bytes were written, deleted them too, and wins, as it does for
      // a window drop (installDropped).
      if (!claim.owned) return;
      if ((bytesDeleted.get(url) ?? 0) !== deletions) {
        console.warn(`drop: ${name}: removed while it was stored`);
        continue;
      }
      if (!stored) {
        console.warn(`drop: ${name} could not be stored — it won't ` +
          "survive a relaunch");
        // The fish swims on, so a silent skip would read as a save —
        // say once per drop that this pack is session-only. packPut
        // can also fail for non-quota reasons (private mode, a dead
        // IndexedDB), so the wording stays cause-agnostic.
        if (storageWarnedAt !== eventStamp) {
          storageWarnedAt = eventStamp;
          showAlert({ icon: "caution",
            text: "Couldn't save dropped add-ons — they'll be gone " +
              "after you reload. If storage is full, remove some " +
              "add-ons to make room.",
            buttons: [{ title: "OK", default: true, cancel: true }] });
        }
      }
      if (epoch !== tankEpoch) {
        console.warn(`drop: ${name}: the tank was emptied while it was read`);
        abandoned++;
        continue;
      }
      const section = p.sheets.size ? "fish" : p.section;
      if (stored) replaceOtherKind(url, section);
      // The archive install path: handleSheets binds the sheet to the
      // url and spawns the fish; scenery keys by url so Overview's
      // Remove clears it.
      // importAddon gives a stored local pack entry === url; record the
      // same binding so the fish's saved identity matches its restore.
      if (p.sheets.size)
        handleSheets(p.sheets, p.name, url, "fish", true, p.care, url);
      if (p.images.size)
        handleImages(p.images.values(), url, p.section, true);
      if (p.layout) handleLayout(p.layout, url, true);
      // Only when the bytes persisted — a dangling record would throw
      // "stored pack missing" on every launch. A pack with fish records
      // as fish (a .REZ's scenery then stays session-only).
      if (stored) recordInstall({ section, inner: p.name, url });
      imported++;
      if (!packName) packName = p.name || name;
      console.info(`${name}: pack imported${stored ? "" : " (session only)"}`);
    }
    // F-42: process dropped photos as backdrops. One at a time — the
    // last photo in the drop wins, matching how same-named packs
    // replace each other. The owner reads one sentence for the whole
    // set: the winner, and what stayed out.
    const photoAdded: PhotoOutcome[] = [];
    const photoRefused: string[] = [];
    for (const [name, file] of photoFiles) {
      if (!canReplace() || wipes !== photoWipes || epoch !== tankEpoch) {
        console.warn(`drop: ${name}: the tank was emptied while it was read`);
        continue;
      }
      const outcome = await handlePhotoDrop(name, file);
      if (outcome.added) photoAdded.push(outcome);
      else photoRefused.push(outcome.note);
      console.info(`photo: ${outcome.note}`);
    }
    const winner = photoAdded.at(-1);
    if (winner) {
      notes.push(photoAdded.length > 1
        ? `Added ${winner.name} as the backdrop, the last of ` +
          `${photoAdded.length} pictures in the drop.`
        : winner.note);
      if (winner.gif)
        notes.push("Only the first frame of an animated GIF is used.");
    }
    notes.push(...photoRefused);
    if (imported)
      notes.push(imported === 1 ? `Added ${packName}.`
                                : `Added ${imported} add-ons.`);
    // One note for the whole drop, however many pictures missed.
    if (badPictures)
      notes.push(`Finsical can't use ${badPictures > 1 ? "those pictures"
        : "that picture"}. Drop a PICT or a 256-color BMP of at ` +
        `least ${BACKDROP_MIN.w} by ${BACKDROP_MIN.h} pixels.`);
    // What dropped disc images held but Finsical couldn't take: files
    // it can't read yet, files a limit left out, and an HFS+ volume,
    // each with its own sentence. Passing notes only — nothing here
    // needs an action.
    if (imageNotes.length) notes.push(imageNotes.join(" "));
    if (notes.length) dropSay(notes.join(" "));
    // Sounds push a note on either outcome, so nothing said yet means
    // the drop had nothing usable at all — unless the work was
    // abandoned (Empty Tank), which is no bad file, so the chip goes
    // quiet instead. A compressed .dmg has its own alert below.
    else if (!imageAlerts.length &&
             reportsUnusableFiles(notes.length, abandoned))
      dropSay(`Finsical can't use ${flat.size === 1 ? "that file" :
        "those files"} — drop an AquaZone .fsh or .azpack, ` +
        "a picture or a sound file.");
    else dropHush();
    if (imageAlerts.length)
      showAlert({ icon: "caution", text: imageAlerts.join(" "),
        buttons: [{ title: "OK", default: true, cancel: true }] });
    if (!imported && !recs.length && !photoFiles.length)
      console.warn("drop: no manifest.json, pack file, or 'snd ' found");
  });
}

window.addEventListener("drop", (e) => {
  e.preventDefault();
  // A modal alert or document window owns the page: the scrim stops
  // taps, so a drop must stand down too, or files import behind the
  // scrim while its feedback paints under it. A view-only tab owns
  // nothing to write to — dropped bytes would land in the owner's
  // origin with no save here to record them.
  if (!dropAllowed()) return;
  // A drop is a gesture — wake audio now so the install feedback can
  // still answer it once the (async) decode finishes.
  audio.unlock();
  // Entries must be read before the handler returns — items invalidate.
  const items = e.dataTransfer?.items;
  const entries: FileSystemEntry[] = [];
  for (let i = 0; items && i < items.length; i++) {
    const ent = items[i]!.webkitGetAsEntry?.();
    if (ent) entries.push(ent);
  }
  // Snapshot the flat list now: the DataTransfer item list is cleared
  // once the drop event finishes dispatching, so reading .files after
  // an await sees nothing.
  const droppedFiles = Array.from(e.dataTransfer?.files ?? []);
  void importDroppedFiles(entries, droppedFiles, e.timeStamp).catch((e) => {
    console.warn("drop failed:", e);
    dropSay("Couldn't finish the drop — the file may be damaged or unsupported.");
  });
});

// Aquazone fish art is stored vertical (profiles in groups 0 and
// groups/2, dorsal toward x=0); orient.ts rotates the profile into a
// canonical dorsal-up pose. Sheets with a pose ring (groups >= 4) carry
// real art for both facings and the roll poses between — turns step the
// ring; simpler sheets mirror group 0 for right-facing fish.

// Tail-wag animation advances on the sim clock (30 tps), not per
// rendered frame — ~4-7 fps at cruise, quicker when startled. Phase is
// integrated per tick so speed changes alter the rate going forward,
// never the accumulated position; a fixed offset keeps fish desynced.
const animPhase = new WeakMap<Fish, number>();
const lastTick = new WeakMap<Fish, number>();
let nextPhase = 0;
function animFrame(f: Fish, nf: number): number {
  if (f.state === "dead") return 0; // a body doesn't wag its tail
  let ph = animPhase.get(f);
  if (ph === undefined) { ph = nextPhase; nextPhase += 1.618; }
  const last = lastTick.get(f) ?? sim.tickCount;
  ph = (ph + Math.max(0, sim.tickCount - last) * (0.1 + f.speed * 0.08))
    % Math.max(1, nf);
  animPhase.set(f, ph);
  lastTick.set(f, sim.tickCount);
  return Math.floor(ph);
}

// Small species draw at the shared art scale and big ones compress
// (fishScale), judged by the body their frames paint; a safety cap
// keeps an unusually large cell from filling the tank.
const MAX_FISH_W = TANK.width * 0.6, MAX_FISH_H = TANK.height * 0.6;
const sheetScales = new WeakMap<SpriteSheet, number>();
/** Frames are stored vertically: a profile is cellH wide once rotated.
 * Memoized: every drawn frame asks, and measuring scans the art. */
function sheetScale(sheet: SpriteSheet): number {
  let s = sheetScales.get(sheet);
  if (s === undefined) {
    const body = bodySize(sheet, restPose(sheet, 1).g);
    s = Math.min(fishScale(body, TANK.width, TANK.height),
                 MAX_FISH_W / sheet.meta.cellH,
                 MAX_FISH_H / sheet.meta.cellW);
    sheetScales.set(sheet, s);
  }
  return s;
}

/** Report a fish's half-extents at full growth to the sim, which
 * scales them by the fish's growth and keeps big bodies inside the
 * glass by them. The extents follow the painted body (paintedHalf-
 * Extents), not the padded cell, so a fish with wide empty margins
 * turns at the glass and the pointer hits what is drawn; the farthest
 * painted edge wins, so off-centre art still cannot clip. Called
 * wherever the fish's sheet can change (spawn, a pack landing
 * resolving waiting fish, restore remaps) rather than while drawing,
 * so no tick runs on stale extents and a newly bound big fish doesn't
 * snap inward on its next tick. */
const paintedBoxes = new WeakMap<SpriteSheet, { halfW: number; halfH: number }>();
function paintedBox(sheet: SpriteSheet): { halfW: number; halfH: number } {
  let b = paintedBoxes.get(sheet);
  if (!b) { b = paintedHalfExtents(sheet); paintedBoxes.set(sheet, b); }
  return b;
}
function bindExtents(f: Fish): void {
  const sheet = sheetOf(f);
  if (!sheet) {
    delete f.halfW; delete f.halfH;
    return;
  }
  const s = sheetScale(sheet);
  const box = paintedBox(sheet);
  f.halfW = box.halfW * s;
  f.halfH = box.halfH * s;
}

/** The scale a fish draws at: its sheet's art scale times its growth.
 * swimCanvas caches a shrunk frame per exact scale, so growth rounds
 * to 0.05 steps (finer than a pixel for most fish) to keep that cache
 * bounded. */
function drawScale(sheet: SpriteSheet, f: Fish): number {
  return sheetScale(sheet) * Math.round(f.scale * 20) / 20;
}

function drawFish(f: Fish): void {
  const sheet = sheetOf(f);
  if (!sheet) return drawPlaceholder(f);
  let cv: HTMLCanvasElement;
  try {
    const pose = fishPose(sheet, f);
    cv = swimCanvas(sheet, animFrame(f, sheet.meta.framesPerGroup),
                    pose.mir, pose.g, drawScale(sheet, f));
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    // A truncated pack can legitimately lack this cell; an uncaught
    // RangeError here would abort the rest of every frame, so fall back.
    return drawPlaceholder(f);
  }
  const sprite = f.state === "dead" ? corpseSprite(cv) : cv;
  ctx.save();
  // finally: a throwing drawImage must not leave its transform behind
  // for everything drawn after it. Whole-pixel offsets: an odd-sized
  // frame would otherwise sit on a half pixel.
  try {
    ctx.translate(Math.round(f.x), Math.round(f.y));
    if (f.state === "dead") bellyUp();
    else {
      if (f.life?.sick) ctx.globalAlpha = 0.55; // wan, but still swimming
      ctx.rotate(pitch(f));
    }
    ctx.drawImage(sprite, -(sprite.width >> 1), -(sprite.height >> 1));
  } finally {
    ctx.restore();
  }
}

/** A dead fish floats belly-up; corpseSprite has already muted its colour. */
function bellyUp(): void {
  ctx.scale(1, -1);
}

// Placeholder until real Aquazone assets are imported: a pixel guppy
// (web/placeholder.ts) whose tail wags on the same clock as real fish.
function drawPlaceholder(f: Fish): void {
  // Takes the fish, not loose numbers: the frame, pitch and growth all
  // come from it, so no caller can pass a pitch where a frame goes.
  const frames = placeholderFrames();
  const cv = frames[animFrame(f, frames.length)]!;
  const sprite = f.state === "dead" ? corpseSprite(cv) : cv;
  const scale = Math.round(f.scale * 20) / 20; // as drawScale rounds it
  ctx.save();
  ctx.translate(Math.round(f.x), Math.round(f.y));
  if (f.state === "dead") bellyUp();
  else if (f.life?.sick) ctx.globalAlpha = 0.55; // wan, but still swimming
  ctx.scale(-f.facing * scale, scale);
  // In the mirrored draw space the pitch angle flips sign.
  if (f.state !== "dead") ctx.rotate(-f.facing * pitch(f));
  ctx.drawImage(sprite, -(sprite.width >> 1), -(sprite.height >> 1));
  ctx.restore();
}

const tankGradient = (() => {
  const g = ctx.createLinearGradient(0, 0, 0, TANK.height);
  g.addColorStop(0, "#2e7fc4");
  g.addColorStop(1, "#14508c");
  return g;
})();

const defaultGravel = (() => {
  const cv = document.createElement("canvas");
  cv.width = TANK.width; cv.height = BOTTOM_PAD;
  const g = cv.getContext("2d")!;
  g.fillStyle = "#8a6d3b";
  g.fillRect(0, 0, cv.width, cv.height);
  return cv;
})();

// The thermometer strip (Effects > Thermometer strip) sticks to the
// front glass at the right, just under the waterline: clear of the
// feeding strip and the gravel's decor.
const THERMO_X = TANK.width - THERMO_W - 3;
const THERMO_Y = SURFACE + 12;
function overThermometer(p: { x: number; y: number }): boolean {
  return effects.thermometer &&
    p.x >= THERMO_X && p.x < THERMO_X + THERMO_W &&
    p.y >= THERMO_Y && p.y < THERMO_Y + THERMO_H;
}

/** The ideal band the fish here share, for the strip's reading. */
function currentIdealBand() {
  return idealBand(sim.fish.map((f) => {
    const care = sim.careOf(f);
    return { dead: f.life?.dead, min: care.tolerance.temp.idealMin,
             max: care.tolerance.temp.idealMax };
  }));
}

/** The strip's centre in client px, through the tube's warp when it
 * is on (tankToClient maps it; pictureRect picks the surface). */
function thermoClientCenter(): { clientX: number; clientY: number } {
  const c = tankToClient(THERMO_X + THERMO_W / 2, THERMO_Y + THERMO_H / 2,
                         pictureRect());
  return { clientX: c.x, clientY: c.y };
}

/** Hide the reading's tip after a while: a keyboard press has no
 * pointerleave to take it down, and a lifted finger leaves none
 * either (onTankLeave's touch path restores the mouse's hover). */
let readingTipTimer: ReturnType<typeof setTimeout> | undefined;

/** Read the strip out loud and on the glass: bare T, or a long press
 * on the strip. The words go to the one live region and to the one
 * tooltip the page already has (#fishtip, the hover's), so a sighted
 * keyboard user sees what a screen reader hears — no second tooltip
 * system. `at` is where a press landed; a key press points at the
 * strip itself. */
function readThermometer(at?: { clientX: number; clientY: number }): void {
  if (!effects.thermometer) {
    say("The thermometer strip is off. The switch is in Preferences," +
        " on the Effects pane.");
    return;
  }
  const text = thermoReading(sim.aquarium.water.temp,
                             sim.aquarium.heater.target,
                             currentIdealBand());
  say(text);
  fishTip.textContent = text;
  placeTip(at ?? thermoClientCenter());
  clearTimeout(readingTipTimer);
  readingTipTimer = setTimeout(() => { fishTip.style.display = "none"; },
                               6000);
}

// Reduced motion freezes the ambient light (caustics, shafts, glint).
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let waterMotion: WaterMotion = reducedMotion.matches ? "still" : "animated";
reducedMotion.addEventListener("change", (e) => {
  waterMotion = e.matches ? "still" : "animated";
});
// Water feedback — glass-tap rings and feed splashes, ticked on the
// sim clock so they animate even while fish pause between decisions.
const ripples: Ripple[] = [];
const splashes: Splash[] = [];
// The snail visitor: armed on the first tick (so a restored tickCount
// counts from the restore, not from zero), then re-armed after each
// crossing. Deliberately rare — minutes between visits.
let snail: SnailVisit | null = null;
let snailNextAt = -1;
const SNAIL_MIN_TICKS = 1800; // one tank minute at 30 tps
/** Ticks until the snail's first visit — sooner than a revisit, so
 * the tank meets it early. */
const snailFirstVisitAt = (from: number): number =>
  from + (6 + Math.random() * 8) * SNAIL_MIN_TICKS;
/** Ticks until the snail's next visit after a crossing ends or its
 * Effects box clears — one expression so the two arms can't drift. */
const snailRevisitAt = (from: number): number =>
  from + (10 + Math.random() * 15) * SNAIL_MIN_TICKS;
const snailSprite = new Map<string, HTMLCanvasElement>();
function drawSnail(x: number, paused: boolean, dir: 1 | -1): void {
  const key = `${dir}${paused ? "p" : ""}`;
  let cv = snailSprite.get(key);
  if (!cv) { cv = snailCanvas(dir, paused); snailSprite.set(key, cv); }
  // Foot row sits a pixel into the gravel strip so it reads planted.
  ctx.drawImage(cv, Math.round(x), TANK.height - BOTTOM_PAD - SNAIL_H + 2);
}
// Tap-popped bubbles: the ring lingers a few ticks where it burst.
const pops: { x: number; y: number; age: number }[] = [];
// The surface's springs, and the waterline drawn from them each frame.
// Pre-filled with the rest-state swell so isFeedZone reads a real line
// even before the first render.
const surface = newSurface();
// Surface columns are indexed by tank x — the widths must agree or
// the waterline, air cover and bubble masking land off by the drift.
if (SURFACE_W !== TANK.width)
  throw new Error(
    `SURFACE_W (${SURFACE_W}) must match TANK.width (${TANK.width})`);
const waterline = surfaceLine(surface, 0, new Int16Array(SURFACE_W));

/** How hard things push the surface, px/tick. */
const PUSH = { pellet: 1.6, newFish: 3.2, pop: 0.35, tap: 0.6 } as const;
/** A fish whose back is within this many px of the surface stirs it. */
const WAKE_DEPTH = 4;
/** Surface push per px/tick of a fish's speed at the top. */
const WAKE_PUSH = 0.05;

/** Droplets where something enters the water, and the waves it makes. */
function splashAt(x: number, y: number, push: number): void {
  if (effects.splashes) splashes.push(newSplash(x, y));
  if (effects.surface) disturbSurface(surface, x, push);
}

/** Per-tick surface forcing: bubbles popping and fish cruising along
 * the top. Taps and splashes push it where they happen. */
function stirSurface(): void {
  for (const b of sim.bubbles)
    if (bubblePops(b.y)) disturbSurface(surface, b.x, PUSH.pop, 1);
  for (const f of sim.fish) {
    const back = f.y - (f.halfH ?? 0) * f.scale;
    if (back > SURFACE + WAKE_DEPTH || f.speed < 0.2) continue;
    // Alternate the sign with the stroke so a wake ripples rather
    // than pressing a trough that follows the fish.
    const sign = f.phase & 4 ? 1 : -1;
    disturbSurface(surface, f.x, sign * f.speed * WAKE_PUSH, 2);
  }
}
/** Depth of the mid-water layer: the light shafts, sinking food and
 * the snail on the gravel. Tall back-row decor sits behind it and
 * catches the light; the front rows cover the food. */
const MID_DEPTH = 0.3;
function drawScenery(source: HTMLCanvasElement, paint: SurfacePaint,
                     floor: number, bounds: SurfaceBounds): void {
  if (!effects.sunlight) { paint(ctx, source); return; }

  drawCausticSurface(ctx, source, paint, sim.light, sim.tickCount,
                     waterMotion, floor, bounds);
}

/** Decor item `i`: at its own place on the floor, bottom planted in
 * the gravel. Art keeps its authored width (no 160 px cap), so a wide
 * piece is pulled inside the glass rather than hanging past it. */
function paintDecor(target: CanvasRenderingContext2D, d: HTMLCanvasElement,
                    x: number, y: number, swayPh: number): void {
  if (waterMotion !== "animated" || !effects.sway) {
    target.drawImage(d, x, y);
    return;
  }
  // Sway per horizontal band — offsets grow toward the tip, so the
  // planted root stays glued while the top drifts. Runs on the sim
  // clock like decor frames: a paused tank holds still. Each band
  // clamps around the planted x, so in-glass pieces never overhang.
  // Anchor the window at x: an oversized or out-of-bounds piece keeps
  // its planted position instead of snapping to a glass edge.
  const xmin = Math.min(x, 0);
  const xmax = Math.max(x, TANK.width - d.width);
  for (let b = 0; b < SWAY_BANDS; b++) {
    const y0 = Math.floor(b * d.height / SWAY_BANDS);
    const y1 = Math.floor((b + 1) * d.height / SWAY_BANDS);
    if (y1 <= y0) continue;
    const dx = swayOffset(sim.tickCount, swayPh,
                          (y0 + y1) / 2 / d.height);
    const bx = Math.min(Math.max(x + dx, xmin), xmax);
    target.drawImage(d, 0, y0, d.width, y1 - y0,
                   bx, y + y0, d.width, y1 - y0);
  }
}

function drawDecor(i: number, floor: number): void {
  const d = decors[i]!;
  const { frames, phase, sway: swayPh } = d;
  const source = frames[decorFrame(sim.tickCount, frames.length, phase)]!;
  const x = decorX(d, source.width);
  const y = TANK.height - DECOR_FLOOR - source.height;
  const margin = Math.ceil(SWAY_AMP);
  drawScenery(source, (target, image) => paintDecor(target, image, x, y, swayPh), floor,
    { x: x - margin, y, w: source.width + margin * 2, h: source.height });
}
function drawMidWater(floor: number): void {
  if (effects.sunlight)
    drawLight(ctx, sim.light, sim.tickCount, waterMotion, floor);

  drawFood(ctx, sim.food);
  // Where fish have settled, faint prints on the glass under them
  // (Effects pane, off by default).
  drawSmudges();
  // The snail crawls the gravel at mid depth, not over the water.
  if (snail) {
    const p = snailPose(snail, sim.tickCount, TANK.width);
    if (p) drawSnail(p.x, p.paused, snail.dir);
  }
}

// The prints live on an offscreen canvas that only changes when a rest
// happens — one blit per frame instead of an ellipse per print. The
// signature covers every input the painting reads: the sequence number
// moves on every rest, the length catches the cap dropping the oldest.
const smudgeCv = document.createElement("canvas");
smudgeCv.width = TANK.width;
smudgeCv.height = TANK.height;
let smudgeSig = "";
function drawSmudges(): void {
  // TANK_SIZE is frozen today; when variable sizes land (F-51), marks
  // painted for one size must not scale into the next.
  if (smudgeCv.width !== TANK.width || smudgeCv.height !== TANK.height) {
    smudgeCv.width = TANK.width;
    smudgeCv.height = TANK.height;
    smudgeSig = ""; // the old marks were painted for the old size
  }
  if (!effects.smudges) {
    if (smudgeSig !== "") {
      smudgeSig = "";
      smudgeCv.getContext("2d")!.clearRect(0, 0, TANK.width, TANK.height);
    }
    return;
  }
  const prints = sim.restPrints;
  // Indexed last item, not .at(-1): the macOS 12 / Safari 15.0 floor
  // predates Array.prototype.at.
  const sig = `${prints.length}:` +
    `${prints.length ? prints[prints.length - 1]!.n : 0}`;
  if (sig !== smudgeSig) {
    smudgeSig = sig;
    const c = smudgeCv.getContext("2d")!;
    c.clearRect(0, 0, TANK.width, TANK.height);
    paintSmudges(c, prints.flatMap(smudgePrint));
  }
  ctx.drawImage(smudgeCv, 0, 0);
}
/** The Finder's selection marquee, black and white dashes round the
 * box x0..x1, y0..y1 in whole tank px. `march` walks the ants on the
 * sim clock, so a paused tank holds them still; reduced motion holds
 * them too, like the water. */
function marquee(x0: number, y0: number, x1: number, y1: number,
                 march: boolean): void {
  ctx.save();
  ctx.setLineDash([2, 2]);
  ctx.lineWidth = 1;
  ctx.lineDashOffset = march && waterMotion === "animated"
    ? -(sim.tickCount % 8) / 2 : 0;
  ctx.strokeStyle = "rgba(0,0,0,.8)";
  ctx.strokeRect(x0 + .5, y0 + .5, x1 - x0 - 1, y1 - y0 - 1);
  ctx.lineDashOffset += 1;
  ctx.strokeStyle = "rgba(255,255,255,.8)";
  ctx.strokeRect(x0 + .5, y0 + .5, x1 - x0 - 1, y1 - y0 - 1);
  ctx.restore();
}
/** Arrange Decorations' cue: a still marquee round every piece, kept
 * inside the glass, and marching round the piece in hand. */
function drawArrangeMarquees(): void {
  for (const d of decors) {
    const f = shownFrame(d);
    const x0 = Math.max(0, decorX(d, f.width));
    const y0 = Math.max(0, TANK.height - DECOR_FLOOR - f.height);
    marquee(x0, y0, Math.min(TANK.width, x0 + f.width),
            Math.min(TANK.height, TANK.height - DECOR_FLOOR),
            arrangeDrag?.d === d);
  }
}
/** Who a frame is for: the live screen, or a Take a Picture souvenir. */
type RenderTarget = "screen" | "picture";
function render(now: Date, target: RenderTarget = "screen"): void {
  // The startup parade owns the canvas until it fades: black, desktop,
  // marching icons — then the tank draws normally under a fading boot
  // screen, so the crossfade needs no compositing machinery.
  let bootFade = -1;
  if (target === "screen" && bootT0 !== null) {
    const elapsed = performance.now() - bootT0;
    const phase = bootPhase(elapsed, bootDoneAt);
    if (phase === "done") bootT0 = null;
    else if (phase === "fade")
      bootFade = fadeProgress(elapsed, bootDoneAt);
    else { drawBoot(ctx, phase, paradeIcons); return; }
  }
  const floor = nightFloor(lighting);
  if (backdropCv) {
    drawScenery(backdropCv, (target, image) => target.drawImage(image, 0, 0), floor,
      { x: 0, y: 0, w: TANK.width, h: TANK.height });
  } else {
    ctx.fillStyle = tankGradient;
    ctx.fillRect(0, 0, TANK.width, TANK.height);
  }
  const gravel = gravelCv ?? (backdropCv ? null : defaultGravel);
  if (gravel) {
    const y = TANK.height - gravel.height;
    drawScenery(gravel, (target, image) => target.drawImage(image, 0, y), floor,
      { x: 0, y, w: gravel.width, h: gravel.height });
  }
  // Decor, fish and the mid-water layer (light, food, snail) draw back
  // to front by depth, so fish pass behind and between the decor.
  const order = drawOrder(decors.map((d) => d.depth),
                          sim.fish.map((f) => f.z), MID_DEPTH);
  for (const l of order) {
    if (l.kind === "decor") drawDecor(l.i, floor);
    else if (l.kind === "fish") drawFish(sim.fish[l.i]!);
    else drawMidWater(floor);
  }

  // The Overview's pick spotlights its fish with a marching-ants
  // marquee — the Finder's own selection cue. Ants march on the sim
  // clock so a paused tank doesn't freeze them mid-stroke. Screen
  // only: a souvenir leaves the marquee out like the other overlays.
  liftStaleSpotlight();
  const focused = target === "screen" && focusId !== null
    ? sim.fish.find((x) => x.id === focusId)
    : undefined;
  if (focused) {
    // halfW/halfH are the fish's unscaled sprite extents; a
    // juvenile's box shrinks with its growth scale. The fallbacks
    // box a fish whose sheet hasn't bound yet.
    const hw = (focused.halfW ?? 10) * focused.scale + 3;
    const hh = (focused.halfH ?? 7) * focused.scale + 3;
    const x0 = Math.max(1, Math.round(focused.x - hw));
    const y0 = Math.max(1, Math.round(focused.y - hh));
    const x1 = Math.min(TANK.width - 1, Math.round(focused.x + hw));
    const y1 = Math.min(TANK.height - 1, Math.round(focused.y + hh));
    marquee(x0, y0, x1, y1, true);
  }

  // Ambient motion (swell, glint, shimmer) holds still under reduced
  // motion; waves from splashes and taps still play out, like ripples.
  const t = waterMotion === "animated" ? sim.tickCount : 0;
  if (effects.surface) {
    surfaceLine(surface, t, waterline);
    drawRefraction(ctx, t);
  } else {
    // The original's waterline: the flat resting row.
    waterline.fill(SURFACE);
  }
  // The lamp lights the air as brightly as the daylight in the water.
  const sun = sunFactor(sim.light, floor);
  // The glare baked into the iMac renders rides over the tank — dim
  // it with the room light so fish stay readable at night. Only on
  // machines that ask (glassR); others' reflections stay put.
  if (machine.glassR !== undefined) {
    const glare = 0.25 + 0.35 * sun;
    if (Math.abs(glare - lastGlare) >= 0.02) {
      lastGlare = glare;
      shellEl.style.setProperty("--glare", String(glare));
    }
  }
  drawAir(ctx, sun, waterline);
  // The waterline divides feeding from tapping, so it brightens while
  // a click would feed. Under the murk and night overlays, so it dims
  // with the water instead of glowing at night.
  drawSurface(ctx, waterline, sun, effects.surface ? t : null,
              overFeedZone);
  drawBubbles(ctx, sim.bubbles, waterline);
  if (effects.splashes) {
    for (const p of pops) drawBubblePop(ctx, p.x, p.y);

    // On the glass, so over the fish: ripples and splashes paint last.
    drawRipples(ctx, ripples);
    drawSplashes(ctx, splashes);
  }

  // Fouled water murks the whole scene.
  if (effects.murk) drawMurk(ctx, sim.waterQuality, t, sim.aquarium.organics());
  // On the glass, so the murk can't cloud it; under the night veil,
  // since a liquid crystal shows by the room's light, not its own.
  if (effects.thermometer)
    ctx.drawImage(thermoCanvas(sim.aquarium.water.temp,
      sharedTempBand(sim.fish.map((f) => ({
        life: { dead: f.life?.dead ?? null },
        care: sim.careOf(f),
      })))), THERMO_X, THERMO_Y);

  // A mouse or pen hovering the dark tank lights it like a torch, in
  // the colors the scene has before the night veil goes on.
  const torch = target === "screen" && effects.torch && lastHover &&
    torchOn() ? lastHover : null;
  torchLit = torch !== null;
  if (torch) keepTorch(ctx, torch.x, torch.y, 1 - sun);
  drawNight(ctx, { light: sim.light, lighting, minutes: minutesOfDay(now),
    cycle: (sim.tickCount % DAY_TICKS) / DAY_TICKS, moonMs: now.getTime() });
  if (torch) drawTorch(ctx);

  // The laser dot rides over the night veil: it is the brightest thing
  // in the tank while the toy is on, exactly as a real dot would be.
  // A saved picture leaves the viewer's pointer out, like the torch.
  if (laser && target === "screen" && !anyOverlayOpen())
    drawLaser(ctx, laser.x, laser.y);

  // The cat presses its paw to the outside of the glass — painted after
  // the murk and night tints, which can't dim what's on the viewer's
  // side (a dark paw would vanish into fouled water otherwise).
  if (pawVisit) {
    const pose = pawPose(pawVisit, sim.tickCount);
    if (pose) drawPaw(pose.x, pose.y);
  }

  // Arranging marks what it can move: over the murk and night veil, so
  // a piece stays findable in the dark. Screen only, like the spotlight.
  if (arranging && target === "screen") drawArrangeMarquees();

  if (paused && target === "screen") {
    ctx.save();
    ctx.fillStyle = "rgba(4,8,24,0.35)";
    ctx.fillRect(0, 0, TANK.width, TANK.height);
    ctx.fillStyle = "#e8e8e8";
    ctx.font = "10px monospace";
    ctx.textAlign = "center";
    ctx.fillText("PAUSED", TANK.width / 2, TANK.height / 2);
    ctx.restore();
  }

  if (bootFade >= 0) {
    ctx.save();
    ctx.globalAlpha = 1 - bootFade;
    drawBoot(ctx, "parade", paradeIcons);
    ctx.restore();
  }
}

// ---- the cat ------------------------------------------------------------
// A Finsical extra (Effects > Cat visits): a paw drops from the top edge
// every few minutes, bats at the glass a couple of times, and leaves.
// Tick-driven, so it pauses with the sim and never fires while the tank
// is hidden.
let pawVisit: PawVisit | null = null;
/** tickCount of the next allowed visit; -1 until first scheduled. */
let pawNextAt = -1;
const pawSwatted = new Set<number>();
/** tickCount of the cat's next visit after one ends or its Effects box
 * clears — one expression so the two arms can't drift. */
const pawRevisitAt = (from: number): number =>
  from + PAW_GAP + Math.floor(Math.random() * PAW_GAP_RANGE);

function pawTick(): void {
  const t = sim.tickCount;
  if (pawNextAt < 0)
    pawNextAt = t + PAW_FIRST + Math.floor(Math.random() * PAW_FIRST_RANGE);
  if (!pawVisit && effects.cat && t >= pawNextAt) {
    pawVisit = { t0: t, x: pawSpawnX(Math.random),
                 swats: 2 + (Math.random() < 0.4 ? 1 : 0) };
  }
  if (!pawVisit) return;
  if (!pawPose(pawVisit, t)) {
    pawVisit = null;
    pawSwatted.clear();
    pawNextAt = pawRevisitAt(t);
    return;
  }
  const sw = pawSwatAt(pawVisit, t);
  if (sw && !pawSwatted.has(sw.i)) {
    pawSwatted.add(sw.i);
    // The bat lands like a hard knock on that spot: startle the fish,
    // ring the glass, slap the surface.
    sim.tap(sw.x, sw.y);
    audio.tap(sw.x, sw.y, TANK.width, TANK.height);
    if (effects.splashes) ripples.push({ x: sw.x, y: sw.y, age: 0 });
    if (effects.surface) disturbSurface(surface, sw.x, PUSH.tap, 8);
  }
}

/** The paw: a leg column to the top edge plus the pixel-art pad. */
function drawPaw(cx: number, top: number): void {
  ctx.fillStyle = PAW_FUR;
  ctx.fillRect(Math.round(cx) - 2, 0, 4, Math.max(0, Math.round(top)));
  const x0 = Math.round(cx - PAW_W / 2), y0 = Math.round(top);
  for (let y = 0; y < PAW_ART.length; y++) {
    const row = PAW_ART[y]!;
    for (let x = 0; x < row.length; x++)
      if (row[x] === "K") ctx.fillRect(x0 + x, y0 + y, 1, 1);
  }
}

// Dinner bell: one soft chime when somebody first starts begging —
// edge-triggered, so a tank that stays hungry doesn't nag, and a fed
// tank re-arms the bell for next time. The re-arm debounces: hunger
// and water quality can both flicker across their thresholds inside
// one episode, so the latch only clears after a sustained lull.
let bellHungry = false;
let bellCalmTicks = 0;
/** Per tick per plant, the chance its foliage releases an oxygen
 * bubble — a thin stream in daylight, not a fountain. */
const PLANT_BUBBLE = 0.006;

/** A line in the tank's diary (web/diary.ts keeps it with the save):
 *  stamped now, in local time. What happens while the tank is away is
 *  noted when the page catches up, not when it happened. */
function recordMilestone(event: string, fishId?: number): void {
  const d = new Date(), p = (n: number) => String(n).padStart(2, "0");
  const ts = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ` +
    `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  journal.push({ date: ts, event,
                 ...(fishId !== undefined ? { fishId } : {}) });
  if (journal.length > DIARY_LIMIT)
    journal.splice(0, journal.length - DIARY_LIMIT);
}

function tickSim(): void {
  const bubbles = sim.bubbles.length;
  const pellets = sim.food.slice();
  sim.notice = noticePoint(notice, sim.tickCount); // curiosity fades
  if (effects.surface) stirSurface();
  sim.tick();
  // Lifecycle: each transition rings its original event sound. A birth
  // also binds the fry's sprite extents and splashes it in.
  let rosterChanged = false;
  let goldenHeard = false;
  for (const e of sim.events.splice(0)) {
    if (e.type === "sick") audio.sick();
    else if (e.type === "dead") {
      audio.dead();
      rosterChanged = true; // the roster shrank — don't resurrect it on reload
      // The diary line was already written by collectEvents, which saw
      // the life model's "died" in the same frame — recording here too
      // would double it.

    } else if (e.type === "birth") {
      bindExtents(e.fish);
      splashAt(e.fish.x, e.fish.y, PUSH.newFish);
      audio.birth();
      rosterChanged = true; // the roster grew
      recordMilestone(`New fry: ${e.fish.species || "Unknown"}`, e.fish.id);
      if (sitFrame >= 0) // collected while the report is pending
        sitEvents.push({ kind: "born",
          name: e.fish.name || e.fish.species || "A fry",
          detail: e.fish.species || "A fish" });
    } else if (e.type === "golden") {
      recordMilestone("Golden meal!", e.fish.id);
      if (!goldenHeard) {
        audio.golden();
        goldenHeard = true;
      }
    }
  }
  if (rosterChanged || goldenHeard) saveTank();
  // Snail visits run on the sim clock so a paused tank's snail waits.
  if (snailNextAt < 0) snailNextAt = snailFirstVisitAt(sim.tickCount);
  if (!snail && effects.snail && sim.tickCount >= snailNextAt)
    snail = snailSpawn(sim.tickCount, Math.random);
  if (snail && !snailPose(snail, sim.tickCount, TANK.width)) {
    snail = null;
    snailNextAt = snailRevisitAt(sim.tickCount);
  }
  // Photosynthesis: while the tank is lit, each plant leaks the odd
  // bubble from its crown — they rise through the same sim path as
  // gravel bubbles and pop at the waterline.
  if (sim.light >= WAKE_LIGHT)
    for (let i = 0; i < decors.length; i++) {
      const d = decors[i]!;
      if (!d.plant || Math.random() >= PLANT_BUBBLE) continue;
      sim.spawnBubble(
        d.x + (Math.random() - 0.5) * 6,
        TANK.height - DECOR_FLOOR - d.frames[0]!.height * 0.7);
    }
  if (effects.surface) tickSurface(surface);
  pawTick();
  // Latch on the chime actually sounding: while the AudioContext is
  // suspended dinnerBell() returns false and we keep waiting, so a
  // hungry tank still rings once audio is unlocked.
  const anyBegging = sim.anyBegging;
  if (anyBegging) {
    bellCalmTicks = 0;
    if (!bellHungry) bellHungry = audio.dinnerBell();
  } else if (bellHungry && ++bellCalmTicks > TICKS_PER_SECOND * 10) {
    bellHungry = false;
  }
  tickRipples(ripples);
  tickSplashes(splashes);
  // A pellet eaten this tick is already spliced out of sim.food — its
  // `eaten` flag still reads on the snapshot taken above.
  for (const p of pellets)
    if (p.eaten && !sim.food.includes(p)) {
      audio.eat(panFor(p.x, TANK.width));
      // The eater gets a grace note where the pellet was: an octave
      // up and quieter.
      playNote(p, 1, NOTE_GRACE_GAIN);
    }
  // A fish entering its roll plays its note; the roll lasts several
  // ticks, so only the transition counts. A fish seen for the first
  // time — the tick it is restored on — is recorded silently: a busy
  // tank would otherwise open with a chord of notes for fish that
  // happened to be mid-turn, which is the one thing the gate exists
  // to stop.
  for (const f of sim.fish) {
    const was = musicState.get(f);
    musicState.set(f, f.state);
    if (was !== undefined && was !== "turn" && f.state === "turn")
      playNote(f, 0, NOTE_GAIN);
  }
  if (effects.splashes)
    for (let i = pops.length - 1; i >= 0; i--)
      if (++pops[i]!.age > 8) pops.splice(i, 1);
  // Sparse bloops: only some spawns make a sound — now that a missing
  // "bubble" record falls back to a synthesized bloop, the draw stays
  // low enough for a full tank to read as ambience, not chatter.
  // Checked per tick so the odds don't depend on how often the tank
  // is drawn.
  if (sim.bubbles.length > bubbles && Math.random() < 0.15) {
    const b = sim.bubbles[sim.bubbles.length - 1]!;
    audio.bubble(panFor(b.x, TANK.width));
  }
}

// Fixed-step sim on rAF. render() depends only on sim state and
// installed art, so a frame without a tick would redraw the same
// picture: at 60 Hz every other frame, at 120 Hz three in four, each
// also re-uploading the CRT texture. Those frames are skipped (the CRT
// grain and flicker then move at the tick rate too).
let acc = 0;
let last = performance.now();
function frame(now: number): void {
  // Schedule first: an exception while drawing must not stop the tank.
  requestAnimationFrame(frame);
  const plan = planFrame(acc, now - last, STEP_MS);
  acc = plan.acc;
  last = now;
  // The light timer follows the Mac's clock; hand the sim this
  // frame's light before it ticks. One Date for the whole frame: the
  // light timer and the night tint read it microseconds apart.
  const frameDate = new Date();
  syncLight(frameDate);
  // Ahead of the tick gate: hover must update (and repaint) even
  // while no tick runs.
  syncFeedHover();
  // Pause freezes the sim clock (hunger, rot, filtration, the demo
  // day) but not the page: hover, the light timer and repaints still
  // run. Dropping the accumulator keeps a long pause from
  // fast-forwarding on resume.
  if (paused) acc = 0;
  const ticks = paused ? 0 : plan.ticks;
  for (let i = 0; i < ticks; i++) tickSim();
  runLife();
  showNotices();
  maybeShowSitReport();
  // Count frames while the sit report is pending: the show gate wants
  // two frames past the catch-up and an empty sim-event queue.
  if (sitFrame >= 0) sitFrame++;
  // An open Get-Info card follows its fish, and moves with the window
  // on a resize, whether or not a tick runs.
  if (infoCard) layoutInfo();
  // The CRT's tube animations (warm-up, collapse, degauss) run on
  // their own clock — collapse in particular must keep drawing after
  // crtOn has already cleared. The boot parade also animates on its
  // own clock: it needs a draw per frame even before the first tick.
  syncAudioHint();
  syncEmptyHint();
  const crtBusy = crt?.animating ?? false;
  // The spotlight lease is wall-clock, so it must be checked on every
  // frame, including ones the loop below skips: a paused tank would
  // otherwise hold a dead Overview's marquee until the next paint.
  // Lifting it asks for that paint, which erases the ants.
  if (liftStaleSpotlight()) requestPaint();
  // The welcome dialog is built only once the tank has painted a ticked
  // frame (welcomeGate): its construction must not gate the first frame
  // or the first tick — measured on a cold profile the build costs ~60 ms
  // at 1x CPU and ~90 ms at 4x, which used to sit inside module
  // evaluation. The check sits above the early return below so the gate
  // is evaluated on every frame, painted or skipped: a paused tank opens
  // the gate (no tick will ever come) and must not depend on a frame
  // happening to paint. A launch in a hidden tab shows the dialog when
  // the tab becomes visible, since no frame runs while hidden.
  if (welcomePending !== null) {
    if (ticks > 0) welcomeTickedFrames++;
    if (welcomeGate(welcomeTickedFrames, paused)) {
      const due = welcomePending;
      welcomePending = null;
      // Registered after frame() re-registered itself, so the dialog is
      // built on the next frame, after the tank's own callback painted.
      requestAnimationFrame(() => showWelcome(due, {
        install: (it) => installAddon(it, false),
        installed: stillListed,
        fishArrived: removePlaceholders,
      }));
    }
  }
  if (ticks === 0 && !frameDirty && !crtBusy && bootT0 === null) return;
  frameDirty = false;
  render(frameDate);
  syncNameTags();
  // A parked cursor doesn't re-hit-test: hide the tip once the fish
  // under it has swum off, and refresh the label while it stays —
  // the state word would otherwise go stale between pointermoves.
  if (lastHover && fishTip.style.display !== "none") {
    const tip = tipForPoint(lastHover);
    if (!tip) fishTip.style.display = "none";
    else if (fishTip.textContent !== tip) {
      fishTip.textContent = tip;
      // A longer label can overflow the edge the last clamp used —
      // re-clamp against the new size.
      if (lastClient) placeTip({ clientX: lastClient.x,
                                 clientY: lastClient.y });
    }
  }
  if (crtOn || crtBusy) crt?.render();
}
// A resize changes the CRT buffer size, and resizing a WebGL canvas
// clears it: draw on the next frame instead of waiting for a tick.
window.addEventListener("resize", requestPaint);
requestAnimationFrame(frame);
// The module has finished evaluating: from here on, a command that
// changes something says so in the live region. The launch restore
// above (setCrt) stayed silent.
announceReady = true;
