// Keep screen on (Android): while the switch is on, the shell holds
// FLAG_KEEP_SCREEN_ON, so the tank runs all day without the screen
// sleeping. Off by default. The preference lives in localStorage like
// the others; only the Android shell can act on it, through the
// window.FinsicalAndroid bridge the shell injects into the tank page
// (MainActivity's PageBridge). Plain functions, so node tests cover
// them with stubbed globals.

/** The localStorage key, alongside the other finsical:* preferences. */
export const KEEP_SCREEN_KEY = "finsical:keepScreenOn";

/** The Android shell's bridge on the tank page, if it runs there. */
type AndroidShell = { keepScreenOn?: (on: boolean) => void };

/** Whether the page runs in the Android app (the bridge is present). */
export function inAndroidShell(): boolean {
  return typeof (globalThis as { FinsicalAndroid?: unknown })
    .FinsicalAndroid !== "undefined";
}

/** The stored flag is a JSON boolean; anything else reads as off. */
export function sanitizeKeepScreenOn(raw: unknown): boolean {
  return raw === true;
}

/** Read the saved flag (default off). */
export function readKeepScreenOn(): boolean {
  try {
    return sanitizeKeepScreenOn(
      JSON.parse(localStorage.getItem(KEEP_SCREEN_KEY) ?? "null"));
  } catch {
    return false;
  }
}

/** Persist the flag and, in the Android shell, apply it now. */
export function applyKeepScreenOn(on: boolean): void {
  localStorage.setItem(KEEP_SCREEN_KEY, JSON.stringify(on));
  const shell = (globalThis as { FinsicalAndroid?: AndroidShell })
    .FinsicalAndroid;
  shell?.keepScreenOn?.(on);
}
