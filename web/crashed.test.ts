// Pins the crash page's words — the shells (macOS, Android, Linux) all
// serve this one web/crashed.html, so the owner reads the same words on
// every system.
// Raw import, the alert.test.ts pattern (web tests have no node types).
import { describe, expect, it } from "vitest";

const html = import.meta.glob<string>("./crashed.html", {
  query: "?raw", import: "default", eager: true,
})["./crashed.html"]!;

describe("crashed.html wording", () => {
  it("has the shared title, text, second lines and buttons", () => {
    expect(html).toContain("Finsical");
    expect(html).toContain(
      "The tank keeps stopping, so Finsical no longer restarts it by itself.");
    // Read the store first, then say which line: found / not found.
    expect(html).toContain("The last saved tank is still here.");
    expect(html).toContain("No saved tank was found.");
    expect(html).toContain("Try Again");
    expect(html).toContain("Export Saved Tank…");
    // After the second failure in a row:
    expect(html).toContain("Start with an Empty Tank");
    // The old save is kept under the sidecar key, never deleted:
    expect(html).toContain('.crash-recovery');
    expect(html).not.toContain('.unreadable');
  });

  it("does not promise that nothing was lost", () => {
    expect(html).not.toContain("nothing was lost");
    expect(html).not.toContain("nothing is lost");
  });
});

describe("crashed.html draws itself without the bundle", () => {
  // osmium.css draws buttons and the title-bar stripes from sprites that
  // installOsmium() registers at runtime; this page loads no bundle, so
  // it must draw them in plain CSS and carry the bitmap font as a file.
  it("carries the Osmium Charcoal bitmap font as a file", () => {
    expect(html).toContain("@font-face");
    expect(html).toContain("assets/osmium-charcoal-12.ttf");
  });

  it("draws the buttons with a plain CSS frame and default ring", () => {
    // 1px black outline, 3px corners, white/grey bevel inside…
    expect(html).toContain("border: 1px solid #000; border-radius: 3px;");
    expect(html).toContain("border-image: none;");
    expect(html).toMatch(/box-shadow:[^;]*inset 1px 1px 0 #fff/);
    expect(html).toMatch(/box-shadow:[^;]*inset -1px -1px 0 #bbb/);
    // …and the default button's second ring 3px outside.
    expect(html).toMatch(
      /\.osm-default\s*{[^}]*0 0 0 3px #000/s);
  });

  it("spans the title bar over the whole window, not the icon column", () => {
    expect(html).toMatch(/\.crashtitlebar\s*{[^}]*grid-column: 1 \/ -1/s);
    // Stripes as gradient lines, not sprite images.
    expect(html).toContain("repeating-linear-gradient");
    expect(html).not.toContain("osm-stripes");
  });

  it("keeps one button row on wide windows and stacks them on narrow", () => {
    expect(html).toMatch(/@media \(max-width: 480px\)/);
    expect(html).toMatch(
      /@media \(max-width: 480px\)\s*{[^@]*flex-direction: column/s);
  });
});
