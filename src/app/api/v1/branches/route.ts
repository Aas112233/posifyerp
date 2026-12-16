import { apiRoute } from '@/lib/server/http/route'
import { branchCreateSchema, type BranchCreateInput } from '@/lib/server/contracts/branches'
import { createBranch, listBranchOptions } from '@/lib/server/services/branches'

// GET /api/v1/branches
//
// The destination pick-list for the stock documents: id, name and city for every branch, whole.
//
// WHY `inventory.view`
//   The only writer of this list's value is a transfer or a request, and both live behind an
//   inventory grant. `staff.view` — where the HR picker gets its branches — would leave a Stock
//   Keeper able to raise the document and unable to name where the goods are going. Nothing on this
//   list is a figure: it is the chain's shop names, which the caller's own transfer history already
//   prints.
//
// It is a bounded master read, not a page: there is no cursor and no limit, because a chain has a
// handful of shops and a picker that needs a "next page" to find a destination is a picker nobody
// fills correctly.
export const GET = apiRoute({ permission: 'inventory.view' }, async () => ({
  data: await listBranchOptions(),
}))


// POST /api/v1/branches   { name, city? }
//
// Opening a location. Until this existed, `branches` was written only by seed scripts: a shop could not
// open a second till without a developer touching the database. `settings.manage` rather than an inventory
// grant, because opening a branch is a decision about the chain, not about its stock.
//
// Idempotency-keyed like every other consequential write: a network stutter must not create two branches
// that then receive transfers separately forever.
export const POST = apiRoute(
  {
    body: branchCreateSchema,
    permission: 'settings.manage',
    idempotent: true,
    rate: { scope: 'branch-write', limit: 30, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({ status: 201, data: await createBranch(principal, body as BranchCreateInput) }),
)
