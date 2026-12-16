import { apiRoute } from '@/lib/server/http/route'
import { trialBalanceSearchSchema, type TrialBalanceSearchQuery } from '@/lib/server/contracts/ledger'
import { getTrialBalance } from '@/lib/server/services/general-ledger'

// GET /api/v1/trial-balance?asOf=YYYY-MM-DD&type=&q=
//
// WHAT THIS IS HONESTLY EXPENSIVE ABOUT
//   A trial balance is a whole-of-history aggregate — every journal line up to `asOf`, grouped by account
//   — and this endpoint does not pretend otherwise to look cheap. It is a statement screen an operator
//   opens deliberately, not a column on a list, and `AGENTS.md` refuses the per-request full-history
//   aggregate precisely on the paths that are hit constantly. The one statement does the grouping, the
//   per-account nets and the grand totals (a window over the aggregate), so the balanced figure cannot
//   come from a different row set than the rows beside it.
//
// WHY IT IS NOT FILTERED BY BRANCH
//   Same fact as the ledger: the book has no branch column, so the trial balance is the shop's.
//
// WHY `asOf` MAY NOT BE IN THE FUTURE
//   "Balanced as of 31 December" printed in April would be a promise about entries that have not been
//   posted yet. The date is the day the book is closed at, and the day has to have happened.
export const GET = apiRoute({ search: trialBalanceSearchSchema, permission: 'accounting.view' }, async ({ search }) => ({
  data: await getTrialBalance(search as TrialBalanceSearchQuery),
}))
