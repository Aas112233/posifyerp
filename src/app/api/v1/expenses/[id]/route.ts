import { apiRoute } from '@/lib/server/http/route'
import { expensePatchSchema, type ExpensePatchInput } from '@/lib/server/contracts/expenses'
import { getExpense, updateExpense } from '@/lib/server/services/expenses'

// GET   /api/v1/expenses/:id
// PATCH /api/v1/expenses/:id   { category?, description?, amount?, spentOn?, paidFromAccountId? }
//
// PATCH, NOT PUT, AND NOT A DELETE
//   Correcting a filed expense is a change to one row of paper, and the fields that are absent stay
//   as they are. There is no DELETE: the endpoint set has none for money that has been spent, because
//   a vanished expense is a hole in an audit trail. The honest reversal is a second row (a refund
//   recorded against the same category) or a journal entry, and both say what happened.
//
// WHY THE WRITE IS NOT IDEMPOTENT-BY-KEY
//   A PATCH here is a whole-field replacement, so replaying it lands on the same value. A POST is not
//   like that, and only the POST carries a key.
export const GET = apiRoute(
  { permission: 'accounting.view' },
  async ({ params }) => ({ data: await getExpense(params.id) }),
)

export const PATCH = apiRoute(
  {
    body: expensePatchSchema,
    permission: 'accounting.post',
    rate: { scope: 'expense-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, params, principal }) => ({
    // The session goes to the service because the period a correction may be written into is decided
    // by a branch, and the only branch in play is the editor's — the expense row has none.
    data: await updateExpense(principal, params.id, body as ExpensePatchInput),
  }),
)
