// Calendar days, kept deliberately away from Date objects.
//
// A business date is a *day* — an invoice is dated 15 January, not to a millisecond
// in any zone. The two ways this goes wrong in JavaScript are both in the language
// spec, not in a library:
//
//   new Date("2026-01-15")          parses as UTC midnight, so rendering it in a
//                                    browser west of Greenwich shows 14 January;
//   someDate.toISOString().slice(0,10) converts to UTC first, so a shop on UTC+3
//                                    gets "yesterday" for every hour before 03:00 local.
//
// So a day in this app is a `YYYY-MM-DD` string. It compares correctly as text
// (lexicographic order is chronological order), it never needs a timezone, and it is
// exactly what a `date` column in Postgres stores. Nothing here ever passes a day
// through `toISOString()`.

/** The locale printed documents are judged by. One constant, so two screens cannot disagree. */
export const APP_LOCALE = "en-US";

/** A calendar day as `YYYY-MM-DD`. */
export type Day = string;

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** True when the value is a real day in the right shape. Empty is not a day. */
export function isDay(value: unknown): value is Day {
  if (typeof value !== "string" || !DAY_PATTERN.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d) return false;
  // Round-trip through the local calendar: 2026-02-30 becomes 1 March, so the parts
  // will not match and the impossible date is rejected.
  const asDate = new Date(y, m - 1, d);
  return asDate.getFullYear() === y && asDate.getMonth() === m - 1 && asDate.getDate() === d;
}

/** Today, as the shop experiences it. Do not replace this with `toISOString()`. */
export function localDay(at: Date = new Date()): Day {
  return [
    String(at.getFullYear()),
    String(at.getMonth() + 1).padStart(2, "0"),
    String(at.getDate()).padStart(2, "0"),
  ].join("-");
}

/** The day an instant falls on *in the shop's own clock*, e.g. a sale's `at`. */
export function dayOfInstant(iso: string | null | undefined): Day | null {
  if (!iso) return null;
  const asDate = new Date(iso);
  return Number.isNaN(asDate.getTime()) ? null : localDay(asDate);
}

/** `-1` when `a` is earlier. Safe on strings because `YYYY-MM-DD` sorts as written. */
export const compareDay = (a: Day, b: Day): number => a.localeCompare(b);

/** Whole days from `from` to `to`; negative when `to` is in the past. */
export function daysBetween(from: Day, to: Day): number {
  const a = Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1, Number(from.slice(8, 10)));
  const b = Date.UTC(Number(to.slice(0, 4)), Number(to.slice(5, 7)) - 1, Number(to.slice(8, 10)));
  return Math.round((b - a) / 86_400_000);
}

/** Day arithmetic in UTC so that no daylight-saving transition can add or steal an hour. */
export function addDays(day: Day, days: number): Day {
  const base = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
  const shifted = new Date(base + days * 86_400_000);
  return [
    String(shifted.getUTCFullYear()),
    String(shifted.getUTCMonth() + 1).padStart(2, "0"),
    String(shifted.getUTCDate()).padStart(2, "0"),
  ].join("-");
}

/** `2026-12` — the key a period row is matched on. */
export const monthKeyOf = (day: Day): string => day.slice(0, 7);

/** "December 2026", for a period label a human recognises. */
export function monthLabelOf(day: Day): string {
  if (!isDay(day)) return "—";
  // Built from the parts, never from `new Date(day)`, so the month cannot drift.
  return new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, 1).toLocaleDateString(APP_LOCALE, {
    month: "long",
    year: "numeric",
  });
}

/**
 * Format a day for the screen or the paper. Optional `weekday` for schedules and
 * `short` for dense tables; the day is assembled from its own digits, so the result
 * is the day the user typed regardless of where the browser sits.
 */
export function formatDay(day: Day | null | undefined, options?: { short?: boolean; weekday?: boolean }): string {
  if (!day || !isDay(day)) return "—";
  const asDate = new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
  return asDate.toLocaleDateString(APP_LOCALE, {
    day: "numeric",
    month: options?.short ? "short" : "long",
    year: "numeric",
    ...(options?.weekday ? { weekday: "short" } : null),
  });
}

/** Format an instant (a full ISO timestamp) for display. Days must not come through here. */
export function formatInstant(iso: string | null | undefined, options?: { withTime?: boolean }): string {
  if (!iso) return "—";
  const asDate = new Date(iso);
  if (Number.isNaN(asDate.getTime())) return "—";
  return asDate.toLocaleDateString
    ? asDate.toLocaleDateString(APP_LOCALE, {
        day: "numeric",
        month: "short",
        year: "numeric",
        ...(options?.withTime ? { hour: "2-digit", minute: "2-digit" } : null),
      })
    : "—";
}
