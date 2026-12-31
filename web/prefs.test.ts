import { describe, expect, it } from "vitest";

// prefs.ts builds its whole DOM at module load, so it cannot run under
// node; pin the wiring by source, the alert.test.ts pattern. The volume
// thumb's re-sync on latch-clear is event wiring, not pure logic.
const src = import.meta.glob<string>("./prefs.ts", {
  query: "?raw", import: "default", eager: true,
})["./prefs.ts"]!.replace(/\s+/g, " ");

describe("the volume thumb re-syncs when its drag latch clears", () => {
  it("re-syncs on the slider's blur, where the latch clears", () => {
    expect(src).toMatch(
      /if \(item\.input === volInput\) \{ volDragging = false; resyncVolume\(\); \}/);
  });

  it("re-syncs on the window-level pointer release too", () => {
    expect(src).toMatch(
      /const endDrags = \(\) => \{ dragging\.clear\(\); volDragging = false; resyncVolume\(\);/);
  });

  it("drops the volume's echo latch and asks the tank for fresh state, " +
     "only while a change is unconfirmed", () => {
    expect(src).toMatch(
      /function resyncVolume\(\): void \{ if \(pendingSound\?\.volume === undefined && soundTouched\.volume === undefined\) return; delete soundTouched\.volume; bus\.post\(\{ op: "hello" \}\); \}/);
  });
});
