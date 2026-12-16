import { apiRoute } from '@/lib/server/http/route'
import { movementSearchSchema, type MovementSearchQuery } from '@/lib/server/contracts/inventory'
import { listMovements } from '@/lib/server/services/inventory'

// GET /api/v1/inventory/movements?productId=&type=&from=&to=&limit=&cursor=
//
// The append-only ledger behind every quantity the module reports. Read-only by
// design: a movement is written by the document that caused it, never by a client
// that wants to correct one. A correction is an adjustment, which has a reason, a
// reference and an approver.
//
// `reports.inventory` does not open this, and `inventory.view` does not open a
// report: a ledger row is an operational fact ("who moved what, when"), and the
// reports API is where the aggregated, period-scoped picture lives.
export const GET = apiRoute(
  { search: movementSearchSchema, permission: 'inventory.view' },
  async ({ search, principal }) => {
    const page = await listMovements(principal, search as MovementSearchQuery)
    return { data: page.rows, meta: { nextCursor: page.nextCursor, hasMore: page.hasMore } }
  },
)
