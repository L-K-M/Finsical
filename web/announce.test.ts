import { describe, expect, it } from "vitest";
import { mountAnnouncer } from "./announce.js";

// main.ts wires the DOM at import time, so it cannot be loaded under
// vitest; the wiring guards read its source instead (the
// tanksurfaces.test.ts pattern). The region must stay mounted and
// polite, and every command that paints its answer on the canvas
// must also speak it.
const src = import.meta.glob<string>("./main.ts", {
  query: "?raw", import: "default", eager: true,
})["./main.ts"]!;

const tick = () => new Promise((r) => setTimeout(r, 5));

/** The source from a command's definition onward — enough to hold the
 * whole function; each message string below exists in one place, so a
 * generous span cannot false-positive. */
const near = (name: string, span = 2600): string => {
  const at = src.search(new RegExp(`(function ${name}\\b|const ${name} =)`));
  expect(at, name).toBeGreaterThanOrEqual(0);
  return src.slice(at, at + span);
};

describe("mountAnnouncer", () => {
  it("writes the message on the next task, not synchronously", async () => {
    const el = { textContent: "" };
    const say = mountAnnouncer(el);
    say("Lamp off.");
    expect(el.textContent).toBe("");
    await tick();
    expect(el.textContent).toBe("Lamp off.");
  });

  it("clears first so an identical repeat is announced again", async () => {
    const el = { textContent: "" };
    const say = mountAnnouncer(el);
    say("Lamp off.");
    await tick();
    say("Lamp off.");
    // Cleared synchronously: the region shows a change again.
    expect(el.textContent).toBe("");
    await tick();
    expect(el.textContent).toBe("Lamp off.");
  });

  it("a newer message cancels the older pending write", async () => {
    const el = { textContent: "" };
    const say = mountAnnouncer(el);
    say("Food dropped.");
    say("Tank paused.");
    await tick();
    expect(el.textContent).toBe("Tank paused.");
  });
});

describe("the tank page's live region", () => {
  it("mounts a polite, atomic status region that stays in the tree", () => {
    expect(src).toMatch(/sayEl\.setAttribute\("role", "status"\)/);
    expect(src).toMatch(/sayEl\.setAttribute\("aria-live", "polite"\)/);
    expect(src).toMatch(/sayEl\.setAttribute\("aria-atomic", "true"\)/);
    expect(src).toMatch(/document\.body\.appendChild\(sayEl\)/);
  });

  it("stands down while the module still evaluates", () => {
    // The launch restore calls setCrt; a restored setting is not a
    // command, so the guard must exist and be lifted at the end.
    expect(src).toMatch(/let announceReady = false;/);
    expect(src).toMatch(/announceReady = true;/);
    const at = src.indexOf("function setCrt");
    expect(src.slice(at, at + 1200)).toContain("announceReady");
  });

  it("speaks what each canvas-painted command did", () => {
    const cases: [string, string][] = [
      ["feedFish", 'say("Food dropped.")'],
      ["toggleLights", 'say(lighting.lamp ? "Lamp on." : "Lamp off.")'],
      ["toggleMute", 'say(soundCfg.muted ? "Sound muted." : "Sound on.")'],
      ["setPaused", 'say(paused ? "Tank paused." : "Tank running.")'],
      ["setNames", 'say(namesOn ? "Name tags on." : "Name tags off.")'],
      ["setZen", '"Zen mode on. Press Z or Escape to leave."'],
      ["setLaser", 'say(laserOn ? "Laser pointer on." : "Laser pointer off.")'],
      ["toggleAutoFeed", 'say(autoFeed ? "Auto-feeder on." : "Auto-feeder off.")'],
      ["changeWater", 'say("Water changed.")'],
    ];
    for (const [fn, message] of cases)
      expect(near(fn), fn).toContain(message);
  });

  it("tells a refused feed why, and a paused tank why feeding did nothing", () => {
    const body = near("feedFish");
    expect(body).toContain('say("The fish still have uneaten food.")');
    expect(body).toContain('say("The tank is paused.")');
  });

  it("says when the CRT effect cannot run here", () => {
    const body = near("setCrt");
    expect(body).toContain('say(crtOn ? "CRT effect on." : "CRT effect off.")');
    expect(body).toMatch(/not available in this browser/);
  });
});
