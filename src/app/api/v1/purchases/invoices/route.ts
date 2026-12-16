import { apiRoute } from '@/lib/server/http/route'
import {
  purchaseInvoiceCreateSchema,
  purchaseInvoiceSearchSchema,
  type PurchaseInvoiceCreateInput,
  type PurchaseInvoiceSearchQuery,
} from '@/lib/server/contracts/purchases'
import { listPurchaseInvoices, receivePurchaseInvoice } from '@/lib/server/services/purchase-invoices'
import { requireIdempotencyKey } from '@/lib/server/services/purchase-documents'

// GET  /api/v1/purchases/invoices?supplierId=&poId=&outstandingOnly=&q=&limit=&cursor=
// POST /api/v1/purchases/invoices   { supplierId, poId?, issuedOn?, supplierRef?, vatTypeId?,
//                                     discount?, freight?, termsDays?, backdateReason?, lines[] }
//
// THIS POST IS THE DELIVERY
//   In this shop the supplier's paper and the goods are one event, so this endpoint is what puts the
//   stock on the shelf: it validates every line, converts to base units, posts the movements and
//   writes the payable in one transaction, and refuses the whole thing if any part of it cannot
//   happen (AGENTS.md → "the purchase invoice is the delivery"). There is no endpoint that stores an
//   invoice without receiving it, and none that receives without a paper to point at.
//
// `purchasing.receive`, not `purchasing.manage`
//   Raising an order is a promise; receiving against it changes what the shelf holds and what the
//   shop owes. Two different powers, and the reorder clerk who may do the first is not automatically
//   the person who does the second.
export const GET = apiRoute(
  { search: purchaseInvoiceSearchSchema, permission: 'purchasing.view' },
  async ({ search, principal }) => {
    const page = await listPurchaseInvoices(principal, search as PurchaseInvoiceSearchQuery)
    return { data: page.rows, meta: { hasMore: page.hasMore, nextCursor: page.nextCursor } }
  },
)

export const POST = apiRoute(
  {
    body: purchaseInvoiceCreateSchema,
    permission: 'purchasing.receive',
    idempotent: true,
    rate: { scope: 'purchasing-write', limit: 60, windowMs: 60_000 },
  },
  async ({ request, body, principal }) => ({
    status: 201,
    data: await receivePurchaseInvoice(principal, body as PurchaseInvoiceCreateInput, requireIdempotencyKey(request)),
  }),
)
