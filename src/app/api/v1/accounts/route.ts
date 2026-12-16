import { apiRoute } from '@/lib/server/http/route'
import { accountCreateSchema, accountSearchSchema, type AccountCreateInput, type AccountSearchQuery } from '@/lib/server/contracts/accounts'
import { createAccount, listAccounts } from '@/lib/server/services/accounts'

// GET  /api/v1/accounts?type=&q=      the chart of accounts
// POST /api/v1/accounts               { code, name, type, parentId? }
//
// WHY THE CHART IS A READ ON `accounting.view` AND NOT ON `products.view`
//   Every picker that needs an account (the expense dialog's paid-from list, the journal line grid) is
//   an accounting question, and the catalogue already has a grant for accounting. Reusing a catalog
//   grant would have meant either widening one or inventing a second name for the same permission.
//
// WHY THERE IS NO PAGINATION HERE
//   `accounts` is a master: the read is the whole chart, ordered the way a statement prints it, so a
//   picker cannot show a page and silently miss the account that exists. It is `units` and `categories`
//   again — see /api/v1/units for the reasoning. What it is NOT is a transaction table, which is why
//   no balance rides along (see the service header).
export const GET = apiRoute({ search: accountSearchSchema, permission: 'accounting.view' }, async ({ search }) => ({
  data: await listAccounts(search as AccountSearchQuery),
}))

export const POST = apiRoute(
  {
    body: accountCreateSchema,
    permission: 'accounting.post',
    idempotent: true,
    rate: { scope: 'accounts-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({ status: 201, data: await createAccount(principal, body as AccountCreateInput) }),
)
