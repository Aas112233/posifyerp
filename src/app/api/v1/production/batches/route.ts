import { apiRoute } from '@/lib/server/http/route'
import { batchCreateSchema, batchSearchSchema, type BatchCreateInput, type BatchSearchQuery } from '@/lib/server/contracts/batches'
import { createBatch, listBatches } from '@/lib/server/services/batches'

// GET  /api/v1/production/batches?q=&state=&limit=&cursor=
// POST /api/v1/production/batches  { productId, batchNo, quantity, producedOn, expiresOn? }
//
// The batch register behind /production: one location's batches, newest first, optionally narrowed to one
// expiry bucket. docs/production-batches.md
//
// WHY THESE GRANTS
//   Reading is `inventory.view`, the same grant as the shelf list — a batch number and an expiry date are
//   stock facts about the same products, and nothing here is money or margin. Writing is `inventory.adjust`
//   rather than a new `production.*` permission: the permission set is seeded data, and inventing a name for
//   it would hand a reviewer a role grid to fill in. `inventory.adjust` is already the grant that says "this
//   person may change what the stock records say", which is exactly what filing a batch is.
//
// There is no PATCH on purpose — see the delete route.
export const GET = apiRoute(
  {
    search: batchSearchSchema,
    permission: 'inventory.view',
  },
  async ({ search, principal }) => {
    const page = await listBatches(principal, search as BatchSearchQuery)
    return { data: page.rows, meta: { nextCursor: page.nextCursor, hasMore: page.hasMore } }
  },
)

export const POST = apiRoute(
  {
    body: batchCreateSchema,
    permission: 'inventory.adjust',
    idempotent: true,
    rate: { scope: 'batch-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({ status: 201, data: await createBatch(principal, body as BatchCreateInput) }),
)
