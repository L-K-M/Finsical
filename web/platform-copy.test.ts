import { describe, expect, it } from "vitest";

// Platform-neutral copy: Finsical ships on macOS, Linux and Android,
// so user-facing strings must not say "Mac" where any device runs.
// Pin by source (the overview.test.ts pattern) since these are
// user-facing strings inside DOM-building code.
const glob = import.meta.glob<string>("./*.{ts,html}", {
  query: "?raw", import: "default", eager: true,
});
const readme = import.meta.glob<string>("../README.md", {
  query: "?raw", import: "default", eager: true,
})["../README.md"] ?? "";
const src = (f: string): string =>
  (glob[`./${f}`] ?? "").replace(/\s+/g, " ");

describe("platform-neutral copy", () => {
  it("prefs.ts does not say 'this Mac' or 'This Mac'", () => {
    const s = src("prefs.ts");
    expect(s).not.toMatch(/[Tt]his Mac/);
    expect(s).not.toMatch(/your Mac/);
  });

  it("prefs.html does not say 'This Mac'", () => {
    expect(src("prefs.html")).not.toMatch(/This Mac/);
  });

  it("menubar.ts About blurb does not say 'modern Macs'", () => {
    expect(src("menubar.ts")).not.toMatch(/modern Macs/);
  });

  it("prefs.ts uses 'device' for the CRT warning", () => {
    expect(src("prefs.ts")).toMatch(/This device can't show the CRT effect/);
  });

  it("prefs.ts uses 'device's clock' for the light timer", () => {
    expect(src("prefs.ts")).toMatch(/the device's clock/);
  });

  it("index.html meta description names all three platforms", () => {
    const s = src("index.html");
    expect(s).toMatch(/for macOS, Linux and Android/);
    // Must not say only "for macOS" without the other platforms.
    expect(s).not.toMatch(/for macOS,(?! Linux)/);
  });

  it("README.md does not say 'your Mac's clock'", () => {
    const s = readme.replace(/\s+/g, " ");
    expect(s).not.toMatch(/your Mac's clock/);
    expect(s).toMatch(/the device's clock/);
  });
});
