import { apiRoute } from '@/lib/server/http/route'
import {
  expenseCreateSchema,
  expenseSearchSchema,
  type ExpenseCreateInput,
  type ExpenseSearchQuery,
} from '@/lib/server/contracts/expenses'
import { createExpense, listExpenses } from '@/lib/server/services/expenses'

// GET  /api/v1/expenses?q=&category=&from=&to=&limit=&cursor=
// POST /api/v1/expenses   { category, description?, amount, spentOn?, paidFromAccountId? }
//
// WHO MAY LOOK, AND WHO MAY FILE
//   `accounting.view` reads, `accounting.post` writes. Those are the catalogue's own grants for this
//   ledger, and they are the pair the expense screen's buttons should be checked against — not
//   `purchasing.view` (which is about goods and suppliers) and not `inventory.*` (which is about
//   quantities). Note what the seed does with them: Owner and Administrator hold both, Cashier and
//   Store Manager hold neither. So in today's role set an expense is filed by the office, not at the
//   counter, and a Store Manager who wants that has to be granted it — the alternative was quietly
//   widening a role while shipping a screen that implies otherwise.
//
// WHY THERE IS NO BRANCH PARAMETER
//   `expenses` has no branch column. The route cannot filter by one, and it will not pretend to: the
//   list is the shop's spending, which is what the `expenses-by-category` report has always said.
export const GET = apiRoute(
  { search: expenseSearchSchema, permission: 'accounting.view' },
  async ({ search }) => {
    const { page, totals } = await listExpenses(search as ExpenseSearchQuery)
    return {
      data: page.rows,
      meta: {
        nextCursor: page.nextCursor,
        hasMore: page.hasMore,
        // Only present for a bounded window: a total over the whole table is the read this repo
        // refuses, so the field is absent rather than computed dishonestly.
        totals,
      },
    }
  },
)

export const POST = apiRoute(
  {
    body: expenseCreateSchema,
    permission: 'accounting.post',
    // A double-tapped Save must not pay the plumber twice. The key is required by the harness, and
    // the row it protects is money that has already left the drawer.
    idempotent: true,
    rate: { scope: 'expense-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({
    status: 201,
    data: await createExpense(principal, body as ExpenseCreateInput),
  }),
)
