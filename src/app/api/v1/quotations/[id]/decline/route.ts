import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { quotationDeclineSchema, type QuotationDeclineInput } from '@/lib/server/contracts/quotations'
import { declineQuotation } from '@/lib/server/services/quotations'

const quoteId = z.string().uuid()

// POST /api/v1/quotations/:id/decline — close the paper with a name and a reason.
// Decline, never delete: the quote was shown to a customer, and the book keeps that fact.
export const POST = apiRoute(
  {
    body: quotationDeclineSchema,
    permission: 'sales.create',
    idempotent: true,
    rate: { scope: 'quotation-decline', limit: 40, windowMs: 60_000 },
  },
  async ({ body, params, principal }) => ({
    data: await declineQuotation(principal, quoteId.parse(params.id), body as QuotationDeclineInput),
  }),
)
