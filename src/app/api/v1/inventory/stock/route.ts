import { apiRoute } from '@/lib/server/http/route'
import { stockSearchSchema, type StockSearchQuery } from '@/lib/server/contracts/inventory'
import { listStock } from '@/lib/server/services/inventory'

// GET /api/v1/inventory/stock?q=&lowOnly=&limit=&cursor=
//
// One branch: the caller's. There is no `branchId` parameter, and that is the point
// rather than an omission — see the note in the service.
//
// `inventory.view` rather than `pos.access`: the counter has its own stock read
// (`GET /api/v1/pos/catalog`) built for a terminal that must stay usable while a
// queue waits, and it returns only what a till needs. This endpoint is the back
// office's picture, with reserved, reorder points and the status that follows from
// them.
export const GET = apiRoute(
  { search: stockSearchSchema, permission: 'inventory.view' },
  async ({ search, principal }) => {
    const page = await listStock(principal, search as StockSearchQuery)
    return { data: page.rows, meta: { nextCursor: page.nextCursor, hasMore: page.hasMore } }
  },
)
