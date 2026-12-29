import { describe, expect, it } from "vitest";
import { LONG_PRESS_MS, MOVE_TOLERANCE_PX, touchDecision, touchStart }
  from "./touchgesture.js";

describe("touchStart", () => {
  it("records the start position and time", () => {
    const g = touchStart(100, 200, 1000);
    expect(g.startX).toBe(100);
    expect(g.startY).toBe(200);
    expect(g.startTime).toBe(1000);
    expect(g.longPressFired).toBe(false);
  });
});

describe("touchDecision", () => {
  const start = () => touchStart(100, 100, 0);

  it("a quick tap is a tap", () => {
    const g = start();
    const r = touchDecision(g, "up", 100, 100, 100);
    expect(r.decision).toBe("tap");
  });

  it("a timeout before the threshold is pending", () => {
    const g = start();
    const r = touchDecision(g, "timeout", 100, 100, LONG_PRESS_MS - 1);
    expect(r.decision).toBe("pending");
    expect(r.next.longPressFired).toBe(false);
  });

  it("a timeout at the threshold fires the long press", () => {
    const g = start();
    const r = touchDecision(g, "timeout", 100, 100, LONG_PRESS_MS);
    expect(r.decision).toBe("long-press");
    expect(r.next.longPressFired).toBe(true);
  });

  it("a timeout past the threshold fires the long press", () => {
    const g = start();
    const r = touchDecision(g, "timeout", 100, 100, LONG_PRESS_MS + 500);
    expect(r.decision).toBe("long-press");
  });

  it("the long press fires only once", () => {
    const g = start();
    const first = touchDecision(g, "timeout", 100, 100, LONG_PRESS_MS);
    expect(first.decision).toBe("long-press");
    const second = touchDecision(first.next, "timeout", 100, 100,
                                  LONG_PRESS_MS + 100);
    expect(second.decision).toBe("pending");
  });

  it("a lift after the long press fired is cancelled (no knock)", () => {
    const g = start();
    const fired = touchDecision(g, "timeout", 100, 100, LONG_PRESS_MS);
    const up = touchDecision(fired.next, "up", 100, 100,
                             LONG_PRESS_MS + 50);
    expect(up.decision).toBe("cancelled");
  });

  it("movement beyond the tolerance cancels the gesture", () => {
    const g = start();
    const r = touchDecision(g, "move", 100 + MOVE_TOLERANCE_PX + 1, 100, 50);
    expect(r.decision).toBe("cancelled");
  });

  it("movement within the tolerance keeps the gesture pending", () => {
    const g = start();
    const r = touchDecision(g, "move", 100 + MOVE_TOLERANCE_PX - 1, 100, 50);
    expect(r.decision).toBe("pending");
  });

  it("movement on lift beyond the tolerance cancels (no tap)", () => {
    const g = start();
    const r = touchDecision(g, "up", 100 + MOVE_TOLERANCE_PX + 1, 100, 50);
    expect(r.decision).toBe("cancelled");
  });

  it("diagonal movement uses Euclidean distance", () => {
    const g = start();
    // dx=8, dy=8 → dist=11.3 > 10 → cancelled
    const r = touchDecision(g, "move", 108, 108, 50);
    expect(r.decision).toBe("cancelled");
  });

  it("a move event within tolerance is pending", () => {
    const g = start();
    const r = touchDecision(g, "move", 105, 105, 50);
    expect(r.decision).toBe("pending");
  });

  it("a down event is always pending", () => {
    const g = start();
    const r = touchDecision(g, "down", 100, 100, 0);
    expect(r.decision).toBe("pending");
  });
});
