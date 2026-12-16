import { apiRoute } from '@/lib/server/http/route'
import { quotationCreateSchema, quotationListSchema, type QuotationCreateInput, type QuotationListQuery } from '@/lib/server/contracts/quotations'
import { createQuotation, listQuotations } from '@/lib/server/services/quotations'

// GET /api/v1/quotations — the quote book, keyset-paged, this branch only.
// `sales.view` for the whole branch's quotes; an exact `quote=` lookup rides the UNIQUE index,
// which is what the counter needs when the customer hands over paper.
export const GET = apiRoute({ search: quotationListSchema, permission: 'sales.view' }, async ({ search, principal }) => {
  const page = await listQuotations(principal, search as QuotationListQuery)
  return {
    data: page.rows,
    meta: { hasMore: page.hasMore, nextCursor: page.nextCursor, pageSize: page.rows.length },
  }
})

// POST /api/v1/quotations — issue paper.
//
// `sales.create`, not a new quotation grant: quoting is promising a sale you are already allowed
// to ring, and inventing a parallel permission here would be a second door to the same room.
// Idempotent because a timed-out create retried without a key is two quotes with two numbers for
// one customer; the lines, VAT and totals are the server's, never the caller's.
export const POST = apiRoute(
  {
    body: quotationCreateSchema,
    permission: 'sales.create',
    idempotent: true,
    rate: { scope: 'quotation-create', limit: 60, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({ status: 201, data: await createQuotation(principal, body as QuotationCreateInput) }),
)
