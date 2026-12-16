import { apiRoute } from '@/lib/server/http/route'
import {
  productionOrderCreateSchema,
  productionOrderSearchSchema,
  type ProductionOrderCreateInput,
  type ProductionOrderSearchQuery,
} from '@/lib/server/contracts/production'
import { createProductionOrder, listProductionOrders } from '@/lib/server/services/production'

// GET  /api/v1/production/orders?state=&q=&limit=&cursor=
// POST /api/v1/production/orders  { productId, quantity, producedOn, note?, lines[] }
//
// The queue behind /production: this location's production orders, newest first, optionally narrowed to one
// state. Filing an order here moves nothing — it is a proposal, and `/approve` is what posts it.
//
// WHY THESE GRANTS
//   `inventory.view` to read and `inventory.adjust` to raise, which is the adjustment module's split applied
//   to the same kind of document: whoever may say "the shelf should be different" may also say "make this".
//   Posting it needs `inventory.approve`, held by fewer roles, and that gap is the point — see
//   docs/production-orders.md.
export const GET = apiRoute(
  {
    search: productionOrderSearchSchema,
    permission: 'inventory.view',
  },
  async ({ search, principal }) => {
    const page = await listProductionOrders(principal, search as ProductionOrderSearchQuery)
    return { data: page.rows, meta: { nextCursor: page.nextCursor, hasMore: page.hasMore } }
  },
)

export const POST = apiRoute(
  {
    body: productionOrderCreateSchema,
    permission: 'inventory.adjust',
    idempotent: true,
    rate: { scope: 'production-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({
    status: 201,
    data: await createProductionOrder(principal, body as ProductionOrderCreateInput),
  }),
)
