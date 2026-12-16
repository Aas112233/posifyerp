import { z } from 'zod'

// The sale-request contract.
//
// WHAT IS NOT IN IT, AND WHY THAT IS THE POINT
//   No price, no line total, no tax, no order total, no receipt number, no branch,
//   no staff id. Every one of those is derived by the server from its own tables and
//   from the session. A client that could send `unitPrice: 0.01` would not be a
//   client with a bug; it would be a till that sells everything for a cent, and no
//   amount of server-side "validation" of a value the server should have computed
//   itself closes that hole.
//
//   `branchId` is absent for the same reason as `staffId`: both come from
//   `app_sessions`. Accepting either from the body is how one branch's operator
//   reads or writes another branch's takings.
//
// QUANTITIES
//   Positive only, and capped. A negative quantity is a return: a different document
//   with its own approval rules and its own ledger entries. Letting one arrive as a
//   negative sale line would put stock back without ever asking whether the refund is
//   allowed.

/** A product line as the client describes it. Prices are not in this shape at all. */
export const saleLineSchema = z.object({
  productId: z.string().uuid(),
  quantity: z.coerce.number().gt(0).lt(1_000_000),
  /** Omitted or null means the product's own base unit. */
  unitId: z.string().uuid().nullish(),
  /** Whole-line money-off in currency. Per-unit price changes stay a manager action. */
  discount: z.coerce.number().gte(0).lte(99_999).default(0),
})

/**
 * The tenders a payment row can express.
 *
 * `store_credit` is still absent, and it is not an oversight: there is no store-credit
 * balance in the schema at all. `customers` holds `due`, `credit_limit` and
 * `loyalty_points`, and none of those is money the shop owes a customer for a return.
 * Overloading one of them to make the tender work would hide a refund balance from the
 * receivables report, which is the same class of defect as a card payment that cannot
 * say which card it spent. It needs its own column and its own ledger.
 *
 * `gift_card` arrived with 0007, which gave `sale_payments` a real `gift_card_id`. What
 * the boundary accepts and what the database can store are the same question, and this
 * list used to answer it honestly by refusing a tender the row could not record.
 */
export const TENDERS = ['cash', 'card', 'mobile_money', 'bank_transfer', 'gift_card'] as const

export const salePaymentSchema = z
  .object({
    method: z.enum(TENDERS),
    amount: z.coerce.number().gt(0).lte(99_999_999),
    reference: z.string().max(120).optional(),
    /**
     * Required for a gift card, forbidden for anything else — the same rule the
     * database enforces in `sale_payments_gift_card_matches_tender`, stated here too so
     * the caller gets a field-level 422 rather than a constraint violation. Two
     * expressions of one rule are acceptable only because they cannot disagree: the
     * schema's is the earlier, friendlier one and the constraint is the one that holds.
     */
    giftCardId: z.string().uuid().optional(),
  })
  .refine((payment) => (payment.method === 'gift_card') === (payment.giftCardId !== undefined), {
    message: 'A gift-card tender has to name the card it is spent from, and no other tender may name one.',
    path: ['giftCardId'],
  })

export const createSaleSchema = z.object({
  terminalId: z.string().uuid(),
  registerId: z.string().uuid().optional(),
  customerId: z.string().uuid().optional(),
  /**
   * The trading day. Server-side default is today. An earlier date is a backdate and
   * needs `sales.backdate` plus an open period — checked in the service, because both
   * facts live in the database rather than in the request.
   */
  saleOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.').optional(),
  lines: z.array(saleLineSchema).min(1).max(300),
  payments: z.array(salePaymentSchema).min(1).max(10),
})

export type CreateSaleRequest = z.infer<typeof createSaleSchema>
export type SaleLineInput = z.infer<typeof saleLineSchema>

/**
 * The only fields a posted sale may be corrected in.
 *
 * Money is absent on purpose. Lines, prices, discounts, tax and tenders are the legal
 * document the customer is holding; editing them in place would make the paper and the book
 * disagree and erase the evidence that the original amount was ever taken. A wrong amount is
 * corrected by voiding the receipt (which keeps its number and reverses stock, drawer and
 * gift-card value) and ringing a new one; goods coming back are a return.
 *
 * What remains is attribution: who the sale belongs to and which trading day it lands on.
 * The day needs `sales.backdate` and an open period, both checked in the service because they
 * live in the database; the contract only refuses a body that has nothing to change.
 */
export const updateSaleSchema = z
  .object({
    /** `null` clears the customer back to a walk-in; omitted leaves it alone. */
    customerId: z.string().uuid().nullable().optional(),
    saleOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.').optional(),
    backdateReason: z.string().trim().min(3).max(300).optional(),
  })
  // Strict so an attempt to send a price, line or total is refused by name instead of being
  // silently stripped and read as "nothing changed".
  .strict()
  .refine((value) => value.customerId !== undefined || value.saleOn !== undefined, {
    message: 'Nothing to change.',
  })

export type UpdateSaleInput = z.infer<typeof updateSaleSchema>
