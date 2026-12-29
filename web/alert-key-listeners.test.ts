import { describe, expect, it } from "vitest";

// Ideas.txt #20: every alert's button set left a window keydown
// listener for the whole session — bindDialogKeys has no unbind.
// The fix replaces per-alert bindDialogKeys calls with one page-owned
// listener that dispatches to the frontmost alert. alert.ts builds DOM
// at import time, so this guard reads its source instead, as
// tanksurfaces.test.ts does for main.ts.
const src = import.meta.glob<string>("./alert.ts", {
  query: "?raw", import: "default", eager: true,
})["./alert.ts"];

describe("alert keyboard listeners", () => {
  it("does not import bindDialogKeys", () => {
    expect(src).not.toMatch(/import\s*\{[^}]*bindDialogKeys/);
  });

  it("has exactly one window-level keydown listener", () => {
    const listeners = (src ?? "").match(
      /window\.addEventListener\(\s*"keydown"/g) ?? [];
    expect(listeners, "window keydown listeners").toHaveLength(1);
  });

  it("dispatches to the frontmost alert via a WeakMap", () => {
    expect(src).toMatch(/frontmost\(\)/);
    expect(src).toMatch(/dialogKeys\.get/);
    expect(src).toMatch(/dialogKeys\.set/);
  });
});
