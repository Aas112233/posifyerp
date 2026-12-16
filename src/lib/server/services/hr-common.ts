import 'server-only'

// The rules the three HR services share.
//
// WHY A BRANCH IS PART OF AN EMPLOYEE
//   A person works at a branch. The database already says so — `staff.branch_id` — and
//   the session row is pinned to it by a composite foreign key, so a session cannot
//   point at a branch its owner does not belong to. What this file adds is the rule
//   that a caller cannot ask about a branch they are not part of, expressed once, in
//   words an operator can read.
//
// WHO MAY LOOK ACROSS BRANCHES
//   The owner role, and only the owner role. A shop of this size has a proprietor who
//   answers for every branch and a manager who answers for their own. A manager who
//   could read another branch's payroll would find out about it by reading, which is
//   not a permission anybody should hold by accident.
//
// WHY THE SCOPE IS DECIDED HERE AND NOT IN THE REQUEST
//   The query string is the caller's opinion. `?branchId=` is how one branch's
//   operator asks for another branch's roster; the predicate is built from the
//   session instead, so the question is never asked of the database at all.

import { ApiError } from '../http/errors'
import { isOwner } from '../security/rbac'
import type { Principal } from '../security/session'

/** `'all'` is the owner: every branch. `'branch'` is everybody else. */
export type HrScope = 'all' | 'branch'

/**
 * True when the caller may read across branches. The owner carries the wildcard `*`,
 * which is the only grant in this application that means "every module, every branch".
 */
export function hrScope(principal: Principal): HrScope {
  return isOwner(principal) ? 'all' : 'branch'
}

/**
 * The branch a caller's read or write is confined to.
 *
 * A requested branch is honoured only for the owner. For anybody else a request for
 * another branch is a refusal, not a silent fall-back to their own — silently
 * returning their own branch's rows for a request that named somebody else's would
 * hide the mistake.
 */
export function resolveBranch(principal: Principal, requestedBranchId?: string | null): string {
  const scope = hrScope(principal)
  if (!requestedBranchId || requestedBranchId === principal.branchId) return principal.branchId
  if (scope === 'all') return requestedBranchId
  throw new ApiError('FORBIDDEN', 'You can only see your own branch.')
}

/**
 * The branch a LIST is confined to.
 *
 * `null` means "every branch", and only the owner ever gets it: their own branch is
 * one branch among several, so an owner who asks for no branch sees the whole shop.
 * Everybody else is pinned to their own branch, and asking for another one is a
 * refusal rather than a quiet fall-back to their own rows — a request that named
 * somebody else's branch and returned the caller's instead would hide the mistake.
 */
export function listBranch(principal: Principal, requestedBranchId?: string | null): string | null {
  const scope = hrScope(principal)
  if (scope === 'all') return requestedBranchId ?? null
  if (requestedBranchId && requestedBranchId !== principal.branchId) {
    throw new ApiError('FORBIDDEN', 'You can only see your own branch.')
  }
  return principal.branchId
}

/**
 * The same rule for a row: is this person in the branch the caller may see?
 *
 * Used by every write that names a person rather than a page — a leave request, an
 * attendance entry, a decision. A row in another branch is refused here, in one
 * place, rather than in each query's WHERE clause where a forgotten predicate would
 * be invisible.
 */
export function assertInBranch(principal: Principal, branchId: string | null | undefined): void {
  if (!branchId) return
  if (hrScope(principal) === 'all') return
  if (branchId !== principal.branchId) {
    throw new ApiError('FORBIDDEN', 'That person belongs to another branch.')
  }
}
