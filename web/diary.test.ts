import { describe, expect, it } from "vitest";
import { DIARY_LIMIT, diaryStamp, latestEntry, sanitizeDiary }
  from "./diary.js";

describe("saved diary", () => {
  it("keeps event identity without carrying runtime or invalid fields", () => {
    const entry = { date: "2026-10-03 12:00:00", event: "New fry: guppy",
                    fishId: 7, runtime: true };
    expect(sanitizeDiary([entry, { ...entry, fishId: -1 }]))
      .toEqual([
        { date: entry.date, event: entry.event, fishId: 7 },
        { date: entry.date, event: entry.event },
      ]);
    expect(entry.runtime).toBe(true);
  });

  it("bounds an imported history to the latest records", () => {
    const entries = Array.from({ length: DIARY_LIMIT + 10 }, (_, fishId) =>
      ({ date: "2026-10-03", event: "Golden meal!", fishId }));
    const out = sanitizeDiary(entries);
    expect(out).toHaveLength(DIARY_LIMIT);
    expect(out[0]?.fishId).toBe(10);
    expect(out[out.length - 1]?.fishId).toBe(DIARY_LIMIT + 9);
  });

  it("shows the newest entry that is not a golden meal", () => {
    const at = (event: string, n: number) =>
      ({ date: `2026-12-0${n} 10:00:00`, event });
    const entries = [at("Golden meal!", 1), at("New fry: neon", 2),
                     at("Golden meal!", 3)];
    expect(latestEntry(entries)?.event).toBe("New fry: neon");
    // A death is never hidden under a later golden meal.
    expect(latestEntry([...entries, at("Nemo has died. Cause: Old age.", 4),
                       at("Golden meal!", 5)])?.event)
      .toMatch(/^Nemo has died/);
    // Golden meals alone still show the newest, as nothing else will.
    const gold = [at("Golden meal!", 1), at("Golden meal!", 2)];
    expect(latestEntry(gold)).toBe(gold[1]);
    expect(latestEntry([])).toBeNull();
  });

  it("stamps an entry in the locale's short date and time", () => {
    expect(diaryStamp("2026-12-29 16:12:05", "en-US"))
      .toBe("12/29/26, 4:12 PM");
    expect(diaryStamp("2026-12-29 16:12:05", "de-DE"))
      .toBe("29.12.26, 16:12");
    // A corrupt or hand-written stamp is shown as it is, not guessed.
    for (const bad of ["2026-12-29", "today", "2026-13-01 10:00:00",
                       "2026-02-30 10:00:00", "2026-12-29 25:00:00"])
      expect(diaryStamp(bad, "en-US")).toBeNull();
  });

  it("accepts old tanks and drops corrupt records", () => {
    for (const raw of [undefined, null, {}, "events"])
      expect(sanitizeDiary(raw)).toEqual([]);
    expect(sanitizeDiary([null, {}, { date: 1, event: "birth" },
                          { date: "today", event: " " }])).toEqual([]);
  });
});
