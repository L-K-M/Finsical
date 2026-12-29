import { describe, expect, it } from "vitest";
import { alertBoxFor, alertBoxIn, alertOriginIn, alertWidth, focusStep }
  from "./alert.js";

// The modal stack's close() wiring needs a real browser to exercise
// focus; pin its ordering by source instead (the overview.test.ts
// pattern): a background alert closing must not hand focus anywhere —
// an in-flight progress window would steal an active dialog's keys.
const src = import.meta.glob<string>("./alert.ts", {
  query: "?raw", import: "default", eager: true,
})["./alert.ts"]!.replace(/\s+/g, " ");

describe("alertWidth", () => {
  it("is the standard width in a roomy window", () => {
    expect(alertWidth(1280)).toBe(340);
  });

  it("narrows to fit the Mac Plus tank window, 8px from each edge", () => {
    expect(alertWidth(330)).toBe(314);
    expect(alertWidth(330.6)).toBe(314);
  });

  it("never goes negative", () => {
    expect(alertWidth(10)).toBe(0);
  });
});

describe("alertBoxFor", () => {
  const viewport = { left: 0, top: 0, width: 1280, height: 800 };
  const hosted = { left: 10, top: 20, width: 400, height: 300 };

  it("prefers the spec's own bounds", () => {
    const own = { left: 1, top: 2, width: 300, height: 200 };
    expect(alertBoxFor(own, hosted, 1280, 800)).toEqual(own);
  });

  it("reads a spec's null as the whole viewport", () => {
    expect(alertBoxFor(null, hosted, 1280, 800)).toEqual(viewport);
  });

  it("falls back to the host's bounds, then the viewport", () => {
    expect(alertBoxFor(undefined, hosted, 1280, 800)).toEqual(hosted);
    expect(alertBoxFor(undefined, null, 1280, 800)).toEqual(viewport);
  });
});

describe("alertOriginIn the whole viewport", () => {
  const viewport = (vw: number, vh: number) =>
    ({ left: 0, top: 0, width: vw, height: vh });

  it("centers across with a third of the spare height above", () => {
    expect(alertOriginIn(viewport(1280, 800), 340, 140))
      .toEqual({ left: 470, top: 220 });
  });

  it("lands on whole pixels", () => {
    expect(alertOriginIn(viewport(331, 431), 314, 150))
      .toEqual({ left: 8, top: 93 });
  });

  it("keeps the top edge on screen when the alert is taller", () => {
    expect(alertOriginIn(viewport(330, 100), 314, 200).top).toBe(8);
  });
});

describe("setAlertSound wiring", () => {
  // showAlert builds DOM, so it can't run here; this guard reads the
  // source instead (the tanksurfaces.test.ts pattern). The hook fires
  // once per alert, when it opens — never on in-place updates or
  // progress ticks, which reuse the same window.
  const src = import.meta.glob<string>("./alert.ts", {
    query: "?raw", import: "default", eager: true,
  })["./alert.ts"];

  it("fires the hook exactly where the alert opens", () => {
    expect(src).toMatch(
      /stack\.push\(alert\);[\s\S]*?try \{ alertSound\?\.\(\); \} catch[\s\S]*?document\.body\.append\(scrim\);/);
  });
});

describe("alertOriginIn", () => {
  // The tank page places alerts inside the machine case's screen, so
  // an alert narrower than the case's tank still centers on it and a
  // standard-width alert narrows instead of overhanging the monitor.
  it("centers on the box, not the viewport", () => {
    // A 320-wide screen at x 352 in a 1024 viewport: a 304-wide alert
    // centers on the screen, 8 px in from its edge after the width
    // clamp narrowed it (alertWidth(320) = 304 keeps EDGE=8).
    expect(alertOriginIn({ left: 352, top: 148, width: 320, height: 200 },
                         304, 120))
      .toEqual({ left: 360, top: 148 + Math.max(8, Math.floor(80 / 3)) });
  });

  it("keeps the top edge EDGE inside the box when the alert is taller",
     () => {
    expect(alertOriginIn({ left: 100, top: 50, width: 300, height: 90 },
                         280, 200).top).toBe(58);
  });

  it("never slides left of the box", () => {
    expect(alertOriginIn({ left: 352, top: 148, width: 300, height: 200 },
                         340, 100).left).toBe(352);
  });

  it("floors a fractional box origin, keeping the text on whole pixels",
     () => {
    const p = alertOriginIn(
      { left: 352.5, top: 148.25, width: 320, height: 200 }, 304, 100);
    expect(Number.isInteger(p.left)).toBe(true);
    expect(Number.isInteger(p.top)).toBe(true);
    expect(p.left).toBe(360);
  });
});

describe("alertBoxIn", () => {
  // The Mac Plus case's screen is 0.733 of its window's width, so these
  // are its rects at the app's default window (310x400), at 340x330 and
  // at the app's minimum (205x265).
  const screen = (left: number, top: number, width: number, height: number) =>
    ({ left, top, width, height });

  it("is the screen while a readable alert fits inside it", () => {
    const s = screen(41, 63, 227, 142);
    expect(alertBoxIn(s)).toBe(s);
  });

  it("falls back to the viewport once the alert would be under 200 px", () => {
    // 340x330: the alert on the screen would be 139 px wide.
    expect(alertBoxIn(screen(92, 55, 155, 97))).toBeNull();
    // 205x265, the Mac app's minimum: 123 px, and its buttons below
    // the window.
    expect(alertBoxIn(screen(33, 37, 150, 94))).toBeNull();
  });

  it("keeps the screen exactly at the minimum width", () => {
    // alertWidth(216) is 200: the first width that still qualifies.
    expect(alertBoxIn(screen(0, 0, 216, 100))).not.toBeNull();
    expect(alertBoxIn(screen(0, 0, 215, 100))).toBeNull();
  });

  it("is nothing for a screen without a size", () => {
    expect(alertBoxIn(null)).toBeNull();
    expect(alertBoxIn(screen(0, 0, 0, 0))).toBeNull();
  });
});

describe("focusStep", () => {
  it("cycles Tab through the buttons and wraps both ways", () => {
    expect(focusStep(2, -1, false)).toBe(0);
    expect(focusStep(2, -1, true)).toBe(1);
    expect(focusStep(2, 0, false)).toBe(1);
    expect(focusStep(2, 1, false)).toBe(0);
    expect(focusStep(2, 0, true)).toBe(1);
  });

  it("keeps focus on the alert when it has no buttons", () => {
    expect(focusStep(0, -1, false)).toBe(-1);
  });
});

describe("close() focus ordering", () => {
  it("captures frontmost before removal and returns before handoff",
     () => {
    const close = src.slice(src.indexOf("close() {"));
    const capture =
      close.indexOf("const wasFrontmost = frontmost() === alert;");
    const removal = close.indexOf("stack.splice(at, 1)");
    const bail = close.indexOf("if (!wasFrontmost) return;");
    const handoff = close.indexOf("windows.get(below)?.().focus(");
    expect(capture).toBeGreaterThanOrEqual(0);
    expect(removal).toBeGreaterThan(capture);
    expect(bail).toBeGreaterThan(removal);
    expect(handoff).toBeGreaterThan(bail);
  });
});
