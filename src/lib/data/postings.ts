"use client";

// Posting dates: the day a document belongs to, as opposed to the moment somebody
// typed it.
//
// Both are needed and they are never the same column. `effective_on` (here: `date`,
// `YYYY-MM-DD`) is the shop's business day — what a receipt, journal entry or bill is
// *dated*, what the VAT period and the month-end close are cut on. `created_at`
// (`timestamptz`, set by the server, never by a form) is the proof of when the keying
// happened. The distance between the two is not noise to be squashed: it is the audit
// trail, and a system that cannot show it cannot answer the question an auditor asks
// about a back-dated document.
//
// So the rules below are what makes letting a user change the date safe rather than a
// hole:
//
//   1. a closed period accepts nothing — this is what ClosePeriodDialog has always
//      promised in its own description text and nothing had ever enforced;
//   2. a date beyond today is refused, because a posting dated ahead is a forecast,
//      and forecasts do not belong in the ledger;
//   3. back-dating further than the allowed window needs an explicit permission, and
//      a reason that is stored with the record;
//   4. nothing here mutates a posted document. Changing a posted date is a reversal
//      plus a new document, so the original intent stays on the record.
//
// Every rule is a pure function of (day, today, actor, module) so the same answer comes
// from the hint under the field, the form's submit handler, and — when the backend
// lands — the API. A guard that lives only in the form is a guard a direct call walks
// past.

import { createCollection } from "@/lib/data/store";
import { periodsStore } from "@/lib/data/collections";
import { addDays, daysBetween, formatDay, isDay, localDay, monthLabelOf, type Day } from "@/lib/dates";
import { rolesHolding, staffAllows } from "@/lib/permissions";

/** Which module is posting. Doubles as the permission namespace: `sales.backdate`. */
export type PostingModule = "sales" | "purchasing" | "accounting" | "inventory" | "production" | "banking";

export type PostingPolicy = {
  id: string;
  /** Back-dating further than this needs `<module>.backdate` and a stored reason. */
  backdateLimitDays: number;
  /** 0 = nothing may be dated in the future. >0 is for accruals a business really runs. */
  allowFutureDays: number;
  /** A beyond-limit back-date asks for a reason even when the person is allowed to do it. */
  requireReasonBeyondLimit: boolean;
};

/**
 * One row, edited on Settings later. The default is a week: enough for the Monday
 * morning pile of Friday paperwork, short enough that a month-end surprise needs a
 * manager.
 */
export const postingPolicyStore = createCollection<PostingPolicy>([
  { id: "posting-policy", backdateLimitDays: 7, allowFutureDays: 0, requireReasonBeyondLimit: true },
]);

export const postingPolicy = (): PostingPolicy => postingPolicyStore.get()[0];

/** Statuses that mean the month is finished. `approved` is what ClosePeriodDialog writes. */
const CLOSED_PERIOD_STATUSES = ["approved", "closed", "locked", "filed"];

export const isClosedPeriod = (status: string): boolean => CLOSED_PERIOD_STATUSES.includes(status.toLowerCase());

/** The period row a day falls inside, if the shop has defined that month at all. */
export function periodCovering(day: Day) {
  if (!isDay(day)) return undefined;
  return periodsStore.get().find((p) => isDay(p.from) && isDay(p.to) && day >= p.from && day <= p.to);
}

/** An undefined month is an open month: nothing has been closed, so nothing is protected yet. */
export function isDayClosed(day: Day): boolean {
  const period = periodCovering(day);
  return period ? isClosedPeriod(period.status) : false;
}

export type PostingDayReview =
  | {
      ok: true;
      /** True when the day is before the day being typed on. */
      backdated: boolean;
      daysBack: number;
      /** The form must collect a reason and store it with the record. */
      needsReason: boolean;
      /** Worth showing on the saved record: "posted 12 days back by Store Manager". */
      note?: string;
    }
  | { ok: false; error: string };

/**
 * Can `actor` post a `module` document dated `day`? Ordered so the worst answer comes
 * first: an invalid day, then a closed month, then the future, then the permission.
 */
export function reviewPostingDay(input: {
  day: string;
  module: PostingModule;
  actor?: string | null;
  today?: Day;
}): PostingDayReview {
  const today = input.today ?? localDay();
  if (!isDay(input.day)) return { ok: false, error: "Choose the date this document belongs to." };

  const day = input.day;
  const period = periodCovering(day);
  if (period && isClosedPeriod(period.status)) {
    return {
      ok: false,
      error: `${period.period} is closed. Reopen it or post on a day inside an open period.`,
    };
  }

  const policy = postingPolicy();
  if (day > today) {
    if (policy.allowFutureDays > 0 && day <= addDays(today, policy.allowFutureDays)) {
      return { ok: true, backdated: false, daysBack: 0, needsReason: false };
    }
    return { ok: false, error: `A posting cannot be dated ahead of today — ${formatDay(day)} has not happened yet.` };
  }

  const daysBack = Math.max(0, daysBetween(day, today));
  if (daysBack === 0) return { ok: true, backdated: false, daysBack: 0, needsReason: false };

  if (daysBack > policy.backdateLimitDays) {
    const permission = `${input.module}.backdate`;
    const allowed = staffAllows(input.actor, permission);
    if (!allowed) {
      const approvers = rolesHolding(permission);
      return {
        ok: false,
        error: `${monthLabelOf(day)} is ${daysBack} days back, past the ${policy.backdateLimitDays}-day window.${
          approvers.length ? ` Ask a ${approvers[0]} to post it.` : " Ask a manager to post it."
        }`,
      };
    }
    return {
      ok: true,
      backdated: true,
      daysBack,
      needsReason: policy.requireReasonBeyondLimit,
      note: `Back-dated ${daysBack} days`,
    };
  }

  return { ok: true, backdated: true, daysBack, needsReason: false, note: daysBack > 2 ? `Posted ${daysBack} days back` : undefined };
}

/**
 * The sentence under the date field while the user is choosing it. Non-blocking by
 * design: it warns about a closed month rather than disabling a calendar, because a
 * disabled control with no explanation is what generates the phone call to the owner.
 */
export function describePostingDay(input: { day: string; module: PostingModule; actor?: string | null; today?: Day }): string {
  const today = input.today ?? localDay();
  if (!isDay(input.day)) return "";
  const period = periodCovering(input.day);
  if (period && isClosedPeriod(period.status)) return `${period.period} is closed — nothing can be posted there.`;
  if (input.day > today) return "Dated ahead of today, which postings are not allowed to be.";
  const review = reviewPostingDay({ ...input, today });
  if (!review.ok) return review.error;
  if (!review.backdated) return "Posted today.";
  return `Back-dated ${review.daysBack} day${review.daysBack === 1 ? "" : "s"}${review.needsReason ? " — a reason is required" : ""}.`;
}

/**
 * The day a document belongs to, preferring what a human chose over what the machine
 * recorded. Falls back to the local day of an instant, never to the raw UTC date.
 */
export function effectiveDayOf(record: { date?: string | null; effectiveOn?: string | null; onDate?: string | null; at?: string | null }): Day {
  for (const candidate of [record.effectiveOn, record.date, record.onDate]) {
    if (candidate && isDay(candidate)) return candidate;
  }
  if (record.at) {
    const stamp = new Date(record.at);
    if (!Number.isNaN(stamp.getTime())) return localDay(stamp);
  }
  return localDay();
}
