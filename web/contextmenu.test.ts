import { describe, expect, it } from "vitest";
import { EDITABLE_SELECTOR, keepsNativeMenu, swallowContextMenu }
  from "./contextmenu.js";

// keepsNativeMenu takes a minimal ClosestCapable interface instead of
// an HTMLElement, so these tests run in vitest's Node environment
// without a DOM. The browser check (scripts/verify-contextmenu.mjs)
// covers the real DOM wiring.

describe("keepsNativeMenu", () => {
  it("returns false for a null target", () => {
    expect(keepsNativeMenu(null)).toBe(false);
  });

  it("returns false for an undefined target", () => {
    expect(keepsNativeMenu(undefined)).toBe(false);
  });

  it("returns false for a target without a closest method", () => {
    expect(keepsNativeMenu({} as never)).toBe(false);
  });

  it("returns false when closest finds no editable ancestor", () => {
    const div = { closest: () => null };
    expect(keepsNativeMenu(div)).toBe(false);
  });

  it("returns true when closest finds an editable ancestor", () => {
    const input = { closest: () => ({ tagName: "INPUT" }) };
    expect(keepsNativeMenu(input)).toBe(true);
  });

  it("asks closest about the editable selector", () => {
    let asked = "";
    const probe = {
      closest: (sel: string) => { asked = sel; return null; },
    };
    keepsNativeMenu(probe);
    expect(asked).toBe(EDITABLE_SELECTOR);
  });

  it("the selector covers every editable element kind", () => {
    for (const kind of ["input", "textarea", "select", "[contenteditable]"])
      expect(EDITABLE_SELECTOR).toContain(kind);
  });
});

describe("swallowContextMenu", () => {
  const event = (target: unknown) => {
    let prevented = false;
    return {
      target,
      preventDefault: () => { prevented = true; },
      get prevented() { return prevented; },
    };
  };

  it("prevents the default on a non-editable target", () => {
    const e = event({ closest: () => null });
    swallowContextMenu(e as never);
    expect(e.prevented).toBe(true);
  });

  it("leaves the default alone inside an editable field", () => {
    const e = event({ closest: () => ({ tagName: "INPUT" }) });
    swallowContextMenu(e as never);
    expect(e.prevented).toBe(false);
  });

  it("prevents the default when the target is null", () => {
    const e = event(null);
    swallowContextMenu(e as never);
    expect(e.prevented).toBe(true);
  });
});
