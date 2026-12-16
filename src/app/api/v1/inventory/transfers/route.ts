import { apiRoute } from '@/lib/server/http/route'
import {
  transferCreateSchema,
  transferSearchSchema,
  type TransferCreateInput,
  type TransferSearchQuery,
} from '@/lib/server/contracts/inventory'
import { createTransfer, listTransfers } from '@/lib/server/services/transfers'

// GET  /api/v1/inventory/transfers?state=&limit=&cursor=
// POST /api/v1/inventory/transfers   { toBranchId, transferredOn?, notes?, lines[] }
//
// WHICH PERMISSION SHIPS STOCK
//   `inventory.adjust`, because moving stock between branches is a change to the
//   quantity on two shelves and the catalogue has no separate transfer grant. It is
//   also the grant that says "this person may alter what the books say is here" —
//   which is exactly the power a transfer exercises. The ORIGIN is never in the body:
//   it is the caller's session branch, so this cannot be used to empty a shop the
//   operator does not work in.
export const GET = apiRoute(
  { search: transferSearchSchema, permission: 'inventory.view' },
  async ({ search, principal }) => {
    const page = await listTransfers(principal, search as TransferSearchQuery)
    return { data: page.rows, meta: { nextCursor: page.nextCursor, hasMore: page.hasMore } }
  },
)

export const POST = apiRoute(
  {
    body: transferCreateSchema,
    permission: 'inventory.adjust',
    // Two legs, one document. A retry that was not idempotent would move the stock a
    // second time and produce a second reference for the same van.
    idempotent: true,
    rate: { scope: 'inventory-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({
    status: 201,
    data: await createTransfer(principal, body as TransferCreateInput),
  }),
)
