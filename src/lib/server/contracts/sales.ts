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
 * The tenders a payment row can express today.
 *
 * `gift_card` and `store_credit` are deliberately absent, and it is not an
 * oversight: `sale_payments` has no column naming WHICH card, or whose credit, is
 * being spent — only a free-text `reference`. Overloading that field as a foreign key
 * would store a money movement whose destination cannot be joined, audited or
 * reversed, and an untraceable gift-card liability is precisely the defect this
 * project refuses to encode. The service refuses both methods by name; the fix is a
 * migration adding `sale_payments.gift_card_id`, not a string in a text column.
 */
export const TENDERS = ['cash', 'card', 'mobile_money', 'bank_transfer'] as const
export const salePaymentSchema = z.object({
  method: z.enum(TENDERS),
  amount: z.coerce.number().gt(0).lte(99_999_999),
  reference: z.string().max(120).optional(),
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
