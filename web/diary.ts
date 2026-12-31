/** A bounded event history; corrupt imported entries must not break a tank. */
export interface DiaryEntry {
  date: string;
  event: string;
  fishId?: number;
}

export const DIARY_LIMIT = 200;

/** The entry the Tank Stats line shows: the newest that is not a
 *  golden meal, or the newest of all when golden meals are all there
 *  is. One pellet in fifty is golden and a fed tank is fed every day,
 *  so otherwise "Golden meal!" would stand on that line most of the
 *  time and a death or a birth would never be seen there. */
export function latestEntry(entries: readonly DiaryEntry[]):
    DiaryEntry | null {
  for (let i = entries.length - 1; i >= 0; i--)
    if (!entries[i]!.event.startsWith("Golden meal")) return entries[i]!;
  return entries.length ? entries[entries.length - 1]! : null;
}

/** "12/29/26, 4:12 PM" in an en-US locale: the diary's date in the
 *  locale's short form. Entries stamp "YYYY-MM-DD HH:MM:SS" in local
 *  time (main.ts recordMilestone); a stamp that is not one has no
 *  short form, and the diary shows it as it is. */
export function diaryStamp(stamp: string, locale?: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(stamp);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as number[];
  const date = new Date(y!, mo! - 1, d!, h!, mi!, s!);
  // Date rolls an impossible day or hour over into the next one.
  if (date.getFullYear() !== y || date.getMonth() !== mo! - 1 ||
      date.getDate() !== d! || date.getHours() !== h! ||
      date.getMinutes() !== mi! || date.getSeconds() !== s!)
    return null;
  return momentFormat(locale).format(date);
}

// One formatter per locale: the diary lists up to DIARY_LIMIT stamps.
const momentFmts = new Map<string | undefined, Intl.DateTimeFormat>();
function momentFormat(locale?: string): Intl.DateTimeFormat {
  let f = momentFmts.get(locale);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, { year: "2-digit", month: "numeric",
      day: "numeric", hour: "numeric", minute: "2-digit" });
    momentFmts.set(locale, f);
  }
  return f;
}

/** Read the latest records, dropping malformed entries and unsaved fields. */
export function sanitizeDiary(raw: unknown): DiaryEntry[] {
  if (!Array.isArray(raw)) return [];

  const out: DiaryEntry[] = [];
  for (const value of raw.slice(-DIARY_LIMIT)) {
    if (!value || typeof value !== "object") continue;
    const v = value as Record<string, unknown>;
    if (typeof v.date !== "string" || typeof v.event !== "string" ||
        !v.event.trim()) continue;

    const entry: DiaryEntry = { date: v.date, event: v.event };
    if (typeof v.fishId === "number" && Number.isInteger(v.fishId) &&
        v.fishId >= 0) entry.fishId = v.fishId;
    out.push(entry);
  }
  return out;
}
