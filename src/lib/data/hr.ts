// The working parts of HR: who has asked for what, how much leave they have left,
// and what a decision actually writes. The screens stay thin because the rules
// live here — entitlements and double-booked dates are the kind of thing that must
// not be re-implemented differently on each screen.

import { claimsStore, leaveStore, staffStore } from "@/lib/data/collections";
import type { ClaimRow, LeaveRequest } from "@/types";

/** Paid leave a person gets in a year unless their record says otherwise. */
export const DEFAULT_LEAVE_ALLOWANCE = 21;

/**
 * The signed-in user, as the rest of this demo app spells it. Decisions are
 * stamped with this so the audit trail exists; it becomes the session user when
 * authentication lands.
 */
export const CURRENT_USER = "Demo Owner";

export type DecisionKind = "approved" | "declined";

const today = () => new Date();

/** Leave is counted per calendar year, which is how an allowance resets. */
export const leaveYear = (iso: string) => new Date(iso).getFullYear() || today().getFullYear();

export const allowanceFor = (staffName: string): number =>
  staffStore.get().find((s) => s.name === staffName)?.annualLeaveDays ?? DEFAULT_LEAVE_ALLOWANCE;

/** Types that eat the paid allowance. Unpaid leave is unlimited but logged. */
const PAID = ["Annual", "Sick", "Other"];

/** Days of paid leave already approved for that person in that year. */
export function usedAllowance(staffName: string, year: number, exceptId?: string): number {
  return leaveStore
    .get()
    .filter(
      (l) =>
        l.staffName === staffName &&
        l.status === "approved" &&
        PAID.includes(l.type) &&
        leaveYear(l.from) === year &&
        l.id !== exceptId,
    )
    .reduce((sum, l) => sum + (Number(l.days) || 0), 0);
}

export function remainingAllowance(staffName: string, year: number, exceptId?: string): number {
  return allowanceFor(staffName) - usedAllowance(staffName, year, exceptId);
}

/**
 * Approved leave that shares any date with the asked-for range. Comparing the
 * ranges rather than the dates is what catches a request that starts inside an
 * existing one, which a plain "same day" test always misses.
 */
export function overlapsApproved(
  staffName: string,
  from: string,
  to: string,
  exceptId?: string,
): LeaveRequest | undefined {
  return leaveStore
    .get()
    .find(
      (l) =>
        l.staffName === staffName &&
        l.status === "approved" &&
        l.id !== exceptId &&
        from <= l.to &&
        to >= l.from,
    );
}

const stamp = (kind: DecisionKind, note?: string) => ({
  status: kind,
  decidedBy: CURRENT_USER,
  decidedAt: new Date().toISOString(),
  decisionNote: note ?? "",
});

export function decideLeave(id: string, kind: DecisionKind, note?: string) {
  leaveStore.update(id, stamp(kind, note) as Partial<LeaveRequest>);
}

export function decideClaim(id: string, kind: DecisionKind, note?: string) {
  claimsStore.update(id, stamp(kind, note) as Partial<ClaimRow>);
}

/** One queue item, whatever it is about, with the decision wired to its store. */
export type ApprovalItem = {
  id: string;
  /** Stable across renders so the table keys do not shuffle while deciding. */
  key: string;
  kind: string;
  who: string;
  what: string;
  status: string;
  asked: string;
  decide: (kind: DecisionKind, note?: string) => void;
};

/**
 * Everything waiting for a decision, read live from the stores — so a request
 * typed a moment ago is here, and deciding removes it from the queue instead of
 * leaving a row that says "pending" forever.
 */
export function approvalQueue(): ApprovalItem[] {
  const leaves = leaveStore
    .get()
    .filter((l) => l.status === "pending")
    .map<ApprovalItem>((l) => ({
      id: l.id,
      key: `leave-${l.id}`,
      kind: "Leave request",
      who: l.staffName,
      what: `${l.type} · ${l.days} day${l.days === 1 ? "" : "s"} · ${l.from} → ${l.to}`,
      status: l.status,
      asked: l.reason,
      decide: (kind, note) => decideLeave(l.id, kind, note),
    }));

  const claims = claimsStore
    .get()
    .filter((c) => c.status === "pending" || c.status === "submitted")
    .map<ApprovalItem>((c) => ({
      id: c.id,
      key: `claim-${c.id}`,
      kind: "Expense claim",
      who: c.who,
      what: `${c.title} · ${c.amount.toFixed(2)}`,
      status: c.status,
      asked: "",
      decide: (kind, note) => decideClaim(c.id, kind, note),
    }));

  return [...leaves, ...claims];
}
