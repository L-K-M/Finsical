// First launch: a new tank holds four stand-in fish and no scenery, so
// Finsical offers to stock it with the starter set (web/starter.ts) in
// a note alert, then shows each download's progress in the same alert.
// Failures end in a caution alert with Try Again, never silently. The
// offer lasts until it is answered, and a stocking that doesn't finish
// is offered again on each launch until it completes or is turned down.
import { showAlert } from "./alert.js";
import type { Alert, AlertButton } from "./alert.js";
import { listAddons, loadProblem } from "./import.js";
import type { Collection, Importable } from "./import.js";
import { resolveStarter, runStarter, starterCollection, unreachedStarter,
         wantsStarterSounds, welcomeOffer } from "./starter.js";
import type { WelcomeAnswer } from "./starter.js";

/** A WelcomeAnswer (or the old "1"). */
const WELCOMED_KEY = "finsical:welcomed";
/** Set once the tank has had its chance at the starter set's sounds:
 * installed or declined through the welcome, or handled by
 * backfillStarterSounds for an older tank. */
const SOUNDS_KEY = "finsical:starterSounds";

export const WELCOME_TEXT = "Welcome to Finsical. Your tank has four stand-in " +
  "fish. Stock it with fish, plants, scenery and sounds from the " +
  "Internet Archive.";
const RETRY_TEXT = "Finsical couldn't finish stocking your tank. Try again?";

export type StarterOffer = "welcome" | "retry";
/** What stopping or turning down Try Again records: after the welcome,
 * a retry on the next launch; after that retry, a decline. */
type GiveUp = Extract<WelcomeAnswer, "retry" | "declined">;

export interface StarterHooks {
  /** The tank's own install path; rejects when the add-on can't be
   * added. */
  install(it: Importable): Promise<void>;
  /** Whether the tank has the add-on: a retry skips what an earlier
   * session installed. */
  installed(it: Importable): boolean;
  /** A starter fish is in the tank: the stand-ins can go. */
  fishArrived(): void;
}

/** What this launch offers, if anything. `pristine`: the tank holds
 * only stand-ins and no add-ons. A saved tank alone doesn't mean the
 * welcome was answered: the tank saves while the welcome is up. */
export function launchOffer(pristine: boolean): StarterOffer | null {
  let answer: string | null;
  try { answer = localStorage.getItem(WELCOMED_KEY); }
  catch { answer = null; } // storage off: nothing can be remembered either
  return welcomeOffer({ answer, pristine });
}

function recordAnswer(answer: WelcomeAnswer): void {
  try { localStorage.setItem(WELCOMED_KEY, answer); }
  catch { /* storage unavailable: the offer comes back next launch */ }
  // The welcome offers the sounds with the rest: declining it declines
  // them too. Installing them marks them as they land (stock).
  if (answer === "declined") markSoundsHandled();
}

function markSoundsHandled(): void {
  try { localStorage.setItem(SOUNDS_KEY, "1"); }
  catch { /* storage unavailable: nothing is remembered anyway */ }
}

/** A tank set up before the starter set had sounds (AZ_WAVES) plays
 * nothing: the Sound pane has no sounds to control. Install them once,
 * without asking, as the welcome would have. Offline, or with the item
 * gone from the archive, the next launch tries again. A tank that has
 * sounds of its own only records that it was handled. */
export async function backfillStarterSounds(
    hooks: { welcomePending: boolean; hasSounds: boolean;
             install(it: Importable): Promise<void> }): Promise<void> {
  let soundsHandled: boolean;
  try { soundsHandled = localStorage.getItem(SOUNDS_KEY) !== null; }
  catch { return; } // storage off: this can't be done just once
  if (!wantsStarterSounds({ ...hooks, soundsHandled })) {
    if (!hooks.welcomePending && !soundsHandled) markSoundsHandled();
    return;
  }
  const items = resolveStarter(await listAddons((c) =>
    c.section === "sounds" && starterCollection(c)));
  if (!items.length) return;
  for (const it of items) await hooks.install(it);
  markSoundsHandled();
}

/**
 * When the first-launch dialog may be built: only once the tank has
 * painted a frame that also ran a sim tick — or the tank is paused, so
 * no tick will ever come. Building the dialog any earlier gates the
 * first frame and the first tick on dialog construction (measured on a
 * cold profile: ~60 ms at 1x CPU, ~90 ms at 4x; see the PR that added
 * this gate). `ticked` counts frames that rendered after running at
 * least one sim tick; the gate opens at the first of them and stays
 * open, so the caller can clear its pending flag once it fires.
 */
export function welcomeGate(ticked: number, paused: boolean): boolean {
  return ticked > 0 || paused;
}

/** Offer the starter set, or on a "retry" launch what's left of it.
 * The welcome counts as unanswered until a button is pressed. Once
 * stocking starts, an unfinished run (a failure or Stop, then Not Now,
 * or the session ending) leaves "retry", and the next launch offers
 * the rest; giving up on that offer declines for good. */
export function showWelcome(offer: StarterOffer, hooks: StarterHooks): void {
  const decline: AlertButton = { title: "Not Now", cancel: true,
    action: (a) => { recordAnswer("declined"); a.close(); } };
  if (offer === "retry") {
    showAlert({
      icon: "caution",
      text: RETRY_TEXT,
      buttons: [decline, { title: "Try Again", default: true,
        action: (a) => { void stock(a, hooks, null, "declined"); } }],
    });
    return;
  }
  recordAnswer("pending");
  showAlert({
    icon: "note",
    text: WELCOME_TEXT,
    buttons: [decline, { title: "Stock the Tank", default: true,
      action: (a) => {
        recordAnswer("retry");
        void stock(a, hooks, null, "retry");
      } }],
  });
}

/** "a", "a and b", "a, b and c". */
export function listNames(names: readonly string[]): string {
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]!}`;
}

/** Milliseconds after which the starter listing hint acknowledges a
 * slow connection. The listing fetches every collection in parallel,
 * each with a 30 s timeout, so a hung network can leave the user
 * staring at an empty progress bar for half a minute. */
export const SLOW_LISTING_MS = 8000;

/** The alert text while the starter set's listing is in flight.
 * Before `SLOW_LISTING_MS` elapsed, the plain looking-up line; after
 * it, a hint that names the likely cause and the offline alternative,
 * so a user on a slow or blocked network is not left guessing whether
 * anything is happening. */
export function listingText(elapsedMs: number): string {
  if (elapsedMs < SLOW_LISTING_MS)
    return "Looking up the starter set on the Internet Archive…";
  return "Still looking up the starter set. The connection seems " +
         "slow. You can Stop and drop files directly, or add them " +
         "later from Tank > Import Add-ons.";
}

/** Install the starter set's missing items (or `retry`, the items that
 * failed last time) with determinate progress, then close the alert or
 * report what didn't make it. `giveUp` is recorded when the user stops
 * or turns down Try Again. */
async function stock(alert: Alert, hooks: StarterHooks,
                     retry: Importable[] | null,
                     giveUp: GiveUp): Promise<void> {
  // A network that never answers must not hold the page under a modal
  // alert: Stop closes it at once and ends the run before the next
  // item. A download already under way still lands (fetches can't be
  // recalled), which is also why the stand-ins may still leave.
  let stopped = false;
  const stop: AlertButton = { title: "Stop", cancel: true,
    action: (a) => { stopped = true; recordAnswer(giveUp); a.close(); } };
  alert.update({ icon: "note", buttons: [stop], progress: 0,
                 text: listingText(0) });
  // A listing that fails comes back as missing items: note which, so
  // they count as out of reach rather than gone from the archive.
  let listingProblem: unknown = null;
  const failedCols: Collection[] = [];
  // After SLOW_LISTING_MS without an answer, tell the user the
  // connection seems slow and name the offline alternative, instead of
  // leaving them staring at an empty progress bar. Cleared on every
  // exit path below, and the callback checks stopped/isOpen so a late
  // timer cannot touch a closed or replaced alert.
  const slowTimer = setTimeout(() => {
    if (!stopped && alert.isOpen)
      alert.progress(listingText(SLOW_LISTING_MS), 0);
  }, SLOW_LISTING_MS);
  const listing = retry ? null : await listAddons(starterCollection,
    undefined, (col, e) => {
      failedCols.push(col);
      listingProblem ??= e ?? new Error("listing failed");
    });
  clearTimeout(slowTimer);
  // listAddons always resolves to an array; listing is only null when
  // retry is set, and then resolveStarter never runs.
  const listed = retry ?? resolveStarter(listing!);
  const unreached = listing ? unreachedStarter(listing, failedCols) : [];
  if (stopped) return;
  if (!listed.length) {
    offerRetry(alert, hooks, null, giveUp,
               "Finsical couldn't reach the Internet Archive. Check " +
               "the connection and try again.");
    return;
  }

  const { failed, problem } = await runStarter(listed, {
    install: (it) => hooks.install(it),
    installed: (it) => hooks.installed(it),
    progress: (i, total, it) => alert.progress(
      it.section === "sounds"
        // The bank started early — by now it is usually mid-flight or
        // done, so "Adding N of M" would lie about what is happening.
        ? `Adding the sound effects (${i + 1} of ${total})…`
        : `Adding ${i + 1} of ${total}: ${it.inner}…`,
      i / total),
    fishArrived: () => hooks.fishArrived(),
    // The bank can land after a Stop; it still counts as handled.
    soundsArrived: markSoundsHandled,
    stopped: () => stopped,
  });
  if (stopped) return;
  if (!failed.length && !unreached.length) {
    recordAnswer("stocked");
    alert.close();
    return;
  }

  // What the listing couldn't reach was never tried, so Try Again
  // looks the set up again (null) rather than retrying only `failed`;
  // runStarter skips whatever went in. The answer stays "retry", so a
  // later launch offers the rest too.
  const what = !retry && !unreached.length && failed.length === listed.length
    ? "the starter set"
    : listNames([...failed, ...unreached].map((f) => f.inner));
  offerRetry(alert, hooks, unreached.length ? null : failed, giveUp,
             `Finsical couldn't add ${what}. ` +
             loadProblem(problem ?? listingProblem));
}

function offerRetry(alert: Alert, hooks: StarterHooks,
                    retry: Importable[] | null,
                    giveUp: GiveUp, text: string): void {
  alert.update({
    icon: "caution",
    text,
    buttons: [
      { title: "Not Now", cancel: true,
        action: (a) => { recordAnswer(giveUp); a.close(); } },
      { title: "Try Again", default: true,
        action: (a) => { void stock(a, hooks, retry, giveUp); } },
    ],
  });
}
