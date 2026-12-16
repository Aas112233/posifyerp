import { apiRoute } from '@/lib/server/http/route'
import { listExpenseCategories, listPaidFromAccounts } from '@/lib/server/services/expenses'

// GET /api/v1/expenses/options
//
// The two bounded lists the expense form is built from, in one round trip.
//
// WHY CATEGORIES COME FROM THE EXPENSES THEMSELVES
//   `expenses.category` is free text — there is no category table to read. The only honest suggestion
//   list is the values already filed, most-used first, capped at fifty. Offering a picker over a
//   table that does not exist, or a free-text box with no hint, both end the same way: "Fuel",
//   "fuel" and "Fuel." as three categories no report will group together.
//
// WHY THE PAID-FROM LIST IS `type = 'asset'`
//   Money leaves something the shop holds — the drawer or the bank — and in this chart of accounts
//   those are assets. An `expense` account is the category side of the posting, which this row already
//   carries, so offering it here would put the same fact in two columns that can disagree. The service
//   refuses a non-asset id on the write, and the route checks the same grant as the read it feeds.
export const GET = apiRoute({ permission: 'accounting.view' }, async () => ({
  data: {
    categories: await listExpenseCategories(),
    accounts: await listPaidFromAccounts(),
  },
}))
