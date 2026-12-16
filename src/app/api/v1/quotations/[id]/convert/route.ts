import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { quotationConvertSchema, type QuotationConvertInput } from '@/lib/server/contracts/quotations'
import { convertQuotation } from '@/lib/server/services/quotations'

const quoteId = z.string().uuid()

// POST /api/v1/quotations/:id/convert — the promise becomes a receipt.
//
// ONE business event, ONE transaction: the service locks the quote, rings the sale through
// `createSaleWithin` on the same client, and marks the quote converted inside the same lock.
// Idempotent on the client's key — and because the sale's own idempotency claim rides that
// same key, a retry after a dropped response replays the FIRST receipt instead of selling the
// basket twice.
//
// `sales.create`: converting is selling. The body is terminal, register and payments — never
// prices; the sale's contract and this route both refuse those.
export const POST = apiRoute(
  {
    body: quotationConvertSchema,
    permission: 'sales.create',
    idempotent: true,
    rate: { scope: 'quotation-convert', limit: 40, windowMs: 60_000 },
  },
  async ({ body, params, principal, request }) => {
    // `idempotent: true` already refused a missing or malformed key before this line runs;
    // the same key doubles as the sale's own claim, so a replay returns the first receipt.
    const key = request.headers.get('idempotency-key')!
    return {
      status: 201,
      data: await convertQuotation(principal, quoteId.parse(params.id), body as QuotationConvertInput, key),
    }
  },
)
