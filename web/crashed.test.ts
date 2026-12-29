// Pins the crash page's words — the shells (macOS, Android, Linux) all
// serve web/crashed.html, and the coordinator fixed this wording.
// Raw import, the alert.test.ts pattern (web tests have no node types).
import { describe, expect, it } from "vitest";

const html = import.meta.glob<string>("./crashed.html", {
  query: "?raw", import: "default", eager: true,
})["./crashed.html"]!;

describe("crashed.html wording", () => {
  it("has the fixed title, text, second lines and buttons", () => {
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
    expect(html).toContain('.unreadable');
  });

  it("does not promise that nothing was lost", () => {
    expect(html).not.toContain("nothing was lost");
    expect(html).not.toContain("nothing is lost");
  });
});
