import { apiRoute } from '@/lib/server/http/route'
import { countCreateSchema, countSearchSchema, type CountCreateInput, type CountSearchQuery } from '@/lib/server/contracts/counts'
import { listCounts, startCount } from '@/lib/server/services/counts'

// GET  /api/v1/inventory/counts?state=&limit=&cursor=
// POST /api/v1/inventory/counts   { categoryIds?, notes? }
//
// A sheet is a document a second person signs, so starting one is idempotent: the
// retry of a timed-out click must not open a second sheet with a second reference and
// a second snapshot of a shelf that has not changed. The BRANCH is the session's —
// counting someone else's shelf is not a feature.
export const GET = apiRoute({ search: countSearchSchema, permission: 'inventory.view' }, async ({ search, principal }) => {
  const page = await listCounts(principal, search as CountSearchQuery)
  return { data: page.rows, meta: { nextCursor: page.nextCursor, hasMore: page.hasMore } }
})

export const POST = apiRoute(
  {
    body: countCreateSchema,
    permission: 'inventory.adjust',
    idempotent: true,
    rate: { scope: 'inventory-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({ status: 201, data: await startCount(principal, body as CountCreateInput) }),
)
