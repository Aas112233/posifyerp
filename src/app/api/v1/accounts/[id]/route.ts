import { apiRoute } from '@/lib/server/http/route'
import { accountPatchSchema, type AccountPatchInput } from '@/lib/server/contracts/accounts'
import { deleteAccount, getAccount, updateAccount } from '@/lib/server/services/accounts'

// GET    /api/v1/accounts/:id
// PATCH  /api/v1/accounts/:id   { code?, name?, type?, parentId? }
// DELETE /api/v1/accounts/:id
//
// THE DELETE IS ALLOWED BECAUSE THE GUARD IS REAL
//   An account that anything references cannot be removed — the service counts journal lines, expenses,
//   fixed assets and sub-accounts and says which and how many. What is left is the mis-typed or
//   duplicated account that nothing was ever posted to, and deleting that is the only way to keep it out
//   of every picker forever. There is no archive flag on this table to offer instead, and pretending
//   otherwise would put a column in a contract that the database cannot store.
//
// NO BALANCE ON THE READ
//   `GET /api/v1/accounts/:id/ledger` is where a balance lives, because a balance is only true as of a
//   date and that request has to name one.
export const GET = apiRoute({ permission: 'accounting.view' }, async ({ params }) => ({
  data: await getAccount(params.id),
}))

export const PATCH = apiRoute(
  {
    body: accountPatchSchema,
    permission: 'accounting.post',
    rate: { scope: 'accounts-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, params, principal }) => ({ data: await updateAccount(principal, params.id, body as AccountPatchInput) }),
)

export const DELETE = apiRoute(
  { permission: 'accounting.post', rate: { scope: 'accounts-write', limit: 60, windowMs: 60_000 } },
  async ({ params, principal }) => ({ data: await deleteAccount(principal, params.id) }),
)
