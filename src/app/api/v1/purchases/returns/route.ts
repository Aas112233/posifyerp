import { apiRoute } from '@/lib/server/http/route'
import {
  purchaseReturnCreateSchema,
  purchaseReturnSearchSchema,
  type PurchaseReturnCreateInput,
  type PurchaseReturnSearchQuery,
} from '@/lib/server/contracts/purchases'
import { createPurchaseReturn, listPurchaseReturns } from '@/lib/server/services/purchase-returns'
import { requireIdempotencyKey } from '@/lib/server/services/purchase-documents'

// GET  /api/v1/purchases/returns?supplierId=&invoiceId=&q=&limit=&cursor=
// POST /api/v1/purchases/returns   { invoiceId, reason, lines[{ productId, quantity }] }
//
// THE CREDIT IS PRICED BY THE SERVER
//   A return takes its unit, fraction and cost from the invoice line the goods came off, so the only
//   thing the caller can state is which product and how many. A contract that accepted a unit cost
//   here would be a way to return one carton at the price of ten and take the difference as supplier
//   credit — the same control the sale-return path applies by pricing a refund from the stored line.
export const GET = apiRoute(
  { search: purchaseReturnSearchSchema, permission: 'purchasing.view' },
  async ({ search, principal }) => {
    const page = await listPurchaseReturns(principal, search as PurchaseReturnSearchQuery)
    return { data: page.rows, meta: { hasMore: page.hasMore, nextCursor: page.nextCursor } }
  },
)

export const POST = apiRoute(
  {
    body: purchaseReturnCreateSchema,
    permission: 'purchasing.receive',
    idempotent: true,
    rate: { scope: 'purchasing-write', limit: 60, windowMs: 60_000 },
  },
  async ({ request, body, principal }) => ({
    status: 201,
    data: await createPurchaseReturn(principal, body as PurchaseReturnCreateInput, requireIdempotencyKey(request)),
  }),
)
