import { describe, expect, it } from "vitest";

// The Import panel's "Choose files…" button is DOM wiring, which this
// suite pins by source (the alert.test.ts pattern): a real picker flow
// needs a browser, so pin what must exist and that the picked files
// reach the same handler a drop uses.
const importSrc = import.meta.glob<string>("./import.ts", {
  query: "?raw", import: "default", eager: true,
})["./import.ts"]!.replace(/\s+/g, " ");
const addonsSrc = import.meta.glob<string>("./addons.ts", {
  query: "?raw", import: "default", eager: true,
})["./addons.ts"]!.replace(/\s+/g, " ");
const mainSrc = import.meta.glob<string>("./main.ts", {
  query: "?raw", import: "default", eager: true,
})["./main.ts"]!.replace(/\s+/g, " ");

describe("Import panel Choose files… button", () => {
  it("offers the pickFiles option a multi-file input and a button", () => {
    expect(importSrc).toMatch(/pickFiles\?: \(files: File\[\]\) => void/);
    // The button's label, a hidden file input that takes several files,
    // and the picked files handed to the host's handler.
    expect(importSrc).toContain("Choose files…");
    expect(importSrc).toMatch(/fileInput\.type = "file"/);
    expect(importSrc).toMatch(/fileInput\.multiple = true/);
    expect(importSrc).toMatch(/pickFiles\?\.\(\s*files\s*\)/);
    // Picking the same file twice must re-fire the change event.
    expect(importSrc).toMatch(/fileInput\.value = ""/);
  });

  it("the Import Add-ons window routes picks and drops through one function", () => {
    // One named handler both the drop listener and the pickFiles option
    // call, so a picked file takes the same path, limits and messages
    // as a dropped one.
    expect(addonsSrc).toMatch(
      /window\.addEventListener\("drop",[^)]*\)\s*=>\s*\{[^}]*takeInFiles\(/);
    expect(addonsSrc).toMatch(/pickFiles: \(files\) => \{[^}]*takeInFiles\(files\)/);
    // The 32 MB cap the tank's drop uses stays on that shared path.
    expect(addonsSrc).toMatch(/takeInFiles[\s\S]*?await prepareDrop\(entries\)/);
    expect(mainSrc).toContain("await prepareDrop(flat)");
  });

  it("the tank page's overlay runs picks through the drop path", () => {
    // pickFiles is a PanelOptions (second) argument of mountImportPanel,
    // not an ImportHandlers member — the button reads opts.pickFiles.
    expect(mainSrc).toMatch(
      /preview: previewOf, \}, \{[^}]{0,500}pickFiles: \(files\) =>/);
    // The shared drop function takes the flat picked list with no
    // folder entries.
    expect(mainSrc).toMatch(
      /importDroppedFiles\(\[\], files, [^)]+\)/);
  });
});
