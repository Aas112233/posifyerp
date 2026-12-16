import { apiRoute } from '@/lib/server/http/route'
import {
  purchaseOrderCreateSchema,
  purchaseOrderSearchSchema,
  type PurchaseOrderCreateInput,
  type PurchaseOrderSearchQuery,
} from '@/lib/server/contracts/purchases'
import { createPurchaseOrder, listPurchaseOrders } from '@/lib/server/services/purchase-orders'
import { requireIdempotencyKey } from '@/lib/server/services/purchase-documents'

// GET  /api/v1/purchases/orders?status=&supplierId=&openOnly=&q=&limit=&cursor=
// POST /api/v1/purchases/orders   { supplierId, orderedOn?, expectedOn?, vatTypeId?, notes?, lines[] }
//
// WHAT THE POST DOES NOT TAKE
//   No branch (the session's), no order number (the database's counter), no total (arithmetic on the
//   lines), no status. A client that could state a purchase order's total could state the shop's
//   commitment to a supplier, and nothing downstream would be able to tell.
//
// WHY `idempotent: true`
//   An order is printed and emailed. A retry that was not deduplicated produces two numbers on two
//   pieces of paper, and the supplier ships both. The key is also stamped on the row, because the
//   replay claim expires and the order does not.
export const GET = apiRoute(
  { search: purchaseOrderSearchSchema, permission: 'purchasing.view' },
  async ({ search, principal }) => {
    const page = await listPurchaseOrders(principal, search as PurchaseOrderSearchQuery)
    return { data: page.rows, meta: { hasMore: page.hasMore, nextCursor: page.nextCursor } }
  },
)

export const POST = apiRoute(
  {
    body: purchaseOrderCreateSchema,
    permission: 'purchasing.manage',
    idempotent: true,
    rate: { scope: 'purchasing-write', limit: 60, windowMs: 60_000 },
  },
  async ({ request, body, principal }) => {
        const key = requireIdempotencyKey(request)
    return { status: 201, data: await createPurchaseOrder(principal, body as PurchaseOrderCreateInput, key) }
  },
)
