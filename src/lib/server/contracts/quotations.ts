import { z } from 'zod'

/**
 * Quotation writes. A quote is paper that PROMISES a price — but the price itself is
 * never an input: `POST /api/v1/quotations` copies it from the catalogue the way
 * `POST /api/v1/sales` does, and a contract with no price field is what keeps a client
 * from learning to offer one. Money never moves on a quote; payments belong to the
 * sale it converts into.
 */

const uuid = z.string().uuid()
const positiveQty = z.coerce.number().gt(0).lt(1_000_000)
const money = z.coerce.number().gte(0).lte(99_999_999)

export const quotationCreateSchema = z.object({
  customerId: uuid.optional(),
  /** `YYYY-MM-DD`. Omitted means the server's today plus the shop's usual 14 days. */
  validUntil: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Validity is a calendar date, YYYY-MM-DD.')
    .optional(),
  note: z.string().trim().max(300).optional(),
  lines: z
    .array(
      z.object({
        productId: uuid,
        quantity: positiveQty,
        unitId: uuid.optional(),
        discount: money.optional(),
      }),
    )
    .min(1)
    .max(200),
})
export type QuotationCreateInput = z.infer<typeof quotationCreateSchema>

export const quotationListSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(2048).optional(),
  status: z.enum(['open', 'converted', 'declined']).optional(),
  /** Exact quote number, the paper-in-hand lookup (UNIQUE `quote_no`). */
  quote: z.string().trim().min(2).max(40).optional(),
})
export type QuotationListQuery = z.infer<typeof quotationListSchema>

export const quotationDeclineSchema = z.object({
  reason: z.string().trim().min(3).max(300),
})
export type QuotationDeclineInput = z.infer<typeof quotationDeclineSchema>

/**
 * Conversion is a SALE wearing the quote's number. The body is exactly what
 * `POST /api/v1/sales` accepts — terminal, optional register and customer, payments —
 * and nothing else. Prices are not inputs here any more than they are at the counter;
 * the receipt the server writes is the legal figure, and the response carries both the
 * receipt and the quote's own promised total so a difference is visible, not silent.
 */
export const quotationConvertSchema = z.object({
  terminalId: uuid,
  registerId: uuid.optional(),
  payments: z
    .array(
      z.object({
        method: z.enum(['cash', 'card', 'mobile_money', 'bank_transfer', 'gift_card']),
        amount: positiveQty,
        reference: z.string().trim().max(80).optional(),
        giftCardId: uuid.optional(),
      }),
    )
    .min(1)
    .max(20),
})
export type QuotationConvertInput = z.infer<typeof quotationConvertSchema>
