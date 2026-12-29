import { describe, expect, it } from "vitest";

// Ideas.txt #20: every alert's button set left a window keydown
// listener for the whole session — bindDialogKeys has no unbind.
// The fix replaces per-alert bindDialogKeys calls with one page-owned
// listener that dispatches to the frontmost alert, bound when the
// first alert opens. The wiring itself needs a browser (run
// verify:pr-integration, "frontmost alerts own Return and Escape"),
// so the guards below read the source, as tanksurfaces.test.ts does
// for main.ts; the last test executes the module in Node instead.
const src = import.meta.glob<string>("./alert.ts", {
  query: "?raw", import: "default", eager: true,
})["./alert.ts"];
const flat = (src ?? "").replace(/\s+/g, " ");

describe("alert keyboard listeners", () => {
  it("does not import bindDialogKeys", () => {
    expect(src).not.toMatch(/import\s*\{[^}]*bindDialogKeys/);
  });

  it("has exactly one window-level keydown listener", () => {
    const listeners = flat.match(
      /window\.addEventListener\("keydown"/g) ?? [];
    expect(listeners, "window keydown listeners").toHaveLength(1);
  });

  it("dispatches to the frontmost alert via a WeakMap", () => {
    expect(src).toMatch(/frontmost\(\)/);
    expect(src).toMatch(/dialogKeys\.get/);
    expect(src).toMatch(/dialogKeys\.set/);
  });

  it("ignores key events whose target is not an Element", () => {
    // A synthetic keydown dispatched on document while an alert is open
    // used to throw on t.closest; only element targets can be inputs,
    // buttons or menus.
    expect(flat).toMatch(/e\.target; if \(t instanceof Element && /);
  });

  it("binds the listener when the first alert opens, once, not at import", () => {
    // The one registration sits inside ensureKeysBound, behind a
    // once-only guard…
    expect(flat).toMatch(/let keysBound = false;/);
    expect(flat).toMatch(
      /function ensureKeysBound\(\): void \{ if \(keysBound\) return; keysBound = true; window\.addEventListener\("keydown", dispatchKeys\); \}/);
    // …and showAlert calls it, so the first alert to open binds it.
    expect(flat).toMatch(
      /export function showAlert\(spec: AlertSpec\): Alert \{ if \(!registered\) \{ [^}]*\} ensureKeysBound\(\);/);
  });

  it("imports in Node without a window", async () => {
    // Regression: the listener used to be registered at module level,
    // so importing alert.ts here (and via welcome.ts in
    // welcome.test.ts) threw "ReferenceError: window is not defined".
    expect(typeof (globalThis as { window?: unknown }).window)
      .toBe("undefined");
    const mod = await import("./alert.js");
    expect(mod.alertWidth(330)).toBe(314);
    expect(mod.alertOpen()).toBe(false);
    expect(mod.focusStep(2, 0, false)).toBe(1);
  });
});
