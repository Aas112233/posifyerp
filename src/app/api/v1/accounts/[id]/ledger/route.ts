import { apiRoute } from '@/lib/server/http/route'
import { ledgerSearchSchema, type LedgerSearchQuery } from '@/lib/server/contracts/ledger'
import { getAccountLedger } from '@/lib/server/services/general-ledger'

// GET /api/v1/accounts/:id/ledger?from=YYYY-MM-DD&to=YYYY-MM-DD&limit=&cursor=
//
// THE WINDOW IS NOT OPTIONAL
//   A ledger is an opening balance plus a set of movements, and the opening balance means something
//   different for every starting date. So `from` and `to` are required by the contract rather than
//   defaulted here: a screen that silently asked for "everything since the beginning" would be running a
//   full-history aggregate on a page view, and printing a brought-forward figure nobody chose.
//
// BRANCH? NO — AND THAT IS THE TABLE'S ANSWER, NOT AN OVERSIGHT
//   `journal_entries` has no `branch_id`. A journal entry is the shop's book, so one account's ledger is
//   the shop's ledger for that account. Filtering it by the caller's branch would need a predicate the
//   data cannot answer, and the two possible results of trying — everything while claiming to be one
//   branch, or nothing while claiming the branch is clean — are both worse than the honest statement
//   above the table.
//
// Money out is text: opening balance, window totals, every line and the running balance are decimal
// strings straight from `numeric(14,2)`, and nothing in this path parses one into a float.
export const GET = apiRoute(
  { search: ledgerSearchSchema, permission: 'accounting.view' },
  async ({ params, search }) => ({ data: await getAccountLedger(params.id, search as LedgerSearchQuery) }),
)
