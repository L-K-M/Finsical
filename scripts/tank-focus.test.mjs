import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

// The tank's keyboard focus wiring lives in index.html and app.css,
// which vitest cannot import (CSS imports are stubbed and the web
// tests carry no node types), so the guards read the sources through
// node:fs from scripts/, the machine-art.test.mjs pattern. The tank
// must be reachable with Tab, say what the keys do (not only the
// mouse), and show exactly one visible ring per mode when the
// keyboard gets it — over the tube's canvas too.
const read = (name) =>
  readFileSync(new URL(`../web/${name}`, import.meta.url), "utf8");
const html = read("index.html");
const css = read("app.css");

/** The canvas#tank tag as written in index.html. */
const tankTag = () => {
  const at = html.search(/<canvas id="tank"/);
  expect(at, "canvas#tank tag").toBeGreaterThanOrEqual(0);
  return html.slice(at, html.indexOf(">", at) + 1);
};

describe("the tank's label names the keys", () => {
  it("keeps role=img on the glass itself", () => {
    expect(tankTag()).toMatch(/role="img"/);
  });

  it("is reachable with the Tab key", () => {
    expect(tankTag()).toMatch(/tabindex="0"/);
  });

  it("says what the keys do, not only the mouse", () => {
    const label = tankTag().match(/aria-label="([^"]*)"/)?.[1] ?? "";
    expect(label).toContain("Aquarium");
    // At least one bare key named, and a pointer to the full list.
    expect(label).toMatch(/\bF\b/);
    expect(label).toMatch(/Shortcuts/);
    // The mouse ways stay named too.
    expect(label).toMatch(/[Cc]lick/);
  });
});

describe("the tank shows a visible focus ring", () => {
  it("rings the picture on keyboard focus, inside the canvas edge", () => {
    expect(css).toMatch(
      /canvas#tank:focus-visible\s*\{[^}]*outline:\s*2px solid #6666cc/);
    expect(css).toMatch(
      /canvas#tank:focus-visible\s*\{[^}]*outline-offset:\s*-/);
  });

  it("suppresses the browser's own outline so one ring shows", () => {
    expect(css).toMatch(
      /canvas#tank:focus:not\(:focus-visible\)\s*\{[^}]*outline:\s*none/);
  });

  it("moves the ring to the aperture over the tube's canvas", () => {
    expect(css).toMatch(
      /body\.crt canvas#tank:focus-visible\s*\{[^}]*outline:\s*none/);
    const at = css.search(/body\.crt #screen:has\(#tank:focus-visible\)::before/);
    expect(at).toBeGreaterThanOrEqual(0);
    const rule = css.slice(at, css.indexOf("}", at));
    expect(rule).toMatch(/position:\s*absolute/);
    expect(rule).toMatch(/border:\s*2px solid #6666cc/);
    expect(rule).toMatch(/pointer-events:\s*none/);
    // Above canvas#crt (z-index 1) so the ring shows with the tube on.
    expect(rule).toMatch(/z-index:\s*[2-9]/);
  });

  it("keeps a ring in forced-colors mode", () => {
    expect(css).toMatch(
      /forced-colors:\s*active[\s\S]{0,500}canvas#tank:focus-visible/);
    expect(css).toMatch(
      /forced-colors:\s*active[\s\S]{0,500}body\.crt #screen:has\(#tank:focus-visible\)/);
  });
});
