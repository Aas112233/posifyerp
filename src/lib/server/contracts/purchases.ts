import { z } from 'zod'
import { pageQuerySchema } from '../http/envelope'

// The purchasing contracts: order, invoice, payable, payment, return.
//
// WHAT THE CLIENT MAY NAME
//   A supplier, a product, a typed quantity, the unit it was typed in, the price on the
//   supplier's paper, and free text. Nothing else.
//
// WHAT THE SERVER DERIVES AND WILL NOT ACCEPT
//   The branch (the session's), the actor (the session's), every document number (the database's
//   own counter), every subtotal, tax figure and total (arithmetic on the line detail, in
//   `numeric`), the payable, the supplier's balance, and the ordered-versus-received state of a
//   purchase order. A contract that took `total` from the browser would be a shop that owes
//   whatever its own clerk typed, and nothing downstream could tell.
//
// WHY A PRICE IS ALLOWED HERE AND NOT ON A SALE
//   On a sale the shop owns the price and the server reads it from the catalog. On a purchase the
//   price belongs to the supplier and is only known when their paper arrives, so the line cost is
//   input. What the server refuses to be told is what that cost *adds up to*.
//
// MONEY IS A STRING
//   `unitCost`, `discount`, `freight` and `amount` arrive as decimal strings and are bound as
//   `numeric` parameters, so no figure in a payable ever passes through a binary float. A
//   quantity is a count of things and arrives as a number, exactly as a sale line's does.

/** `YYYY-MM-DD`. The business day the document belongs to, not the instant it was keyed. */
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.')

/** Currency to two decimals, non-negative. Matches `numeric(14,2)` rather than a taste. */
const money = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Send money as a decimal string with at most two decimals.')

/** A typed quantity: positive, and bounded below the column so a typo is a 422, not a truncation. */
const typedQuantity = z.coerce.number().gt(0, 'A purchase line carries a positive quantity.').lt(1_000_000)

const uuid = z.string().uuid()

/**
 * A line the operator typed: the product, the quantity in the unit they chose, and the price on
 * the paper. `unitId` is resolved against that product's own units by the service, so "2 Cartons"
 * of a product not stocked in cartons is a refusal rather than a silent 24× error.
 */
const purchaseLineSchema = z.object({
  productId: uuid,
  quantity: typedQuantity,
  unitId: uuid.nullish(),
  unitCost: money,
})

/**
 * One line per product, stated in the contract.
 *
 * The line tables have no unique constraint on (document, product), so two rows for one product
 * would be stored — and the unit cost of the second would silently decide what the ledger calls
 * the price of that delivery. The stock and payable checks would then each see one line against
 * the same starting figure, which is the same class of defect the adjustment contract refuses for
 * the same reason.
 */
const oneLinePerProduct = (lines: { productId: string }[]) =>
  new Set(lines.map((line) => line.productId)).size === lines.length

// ---------------------------------------------------------------------------
// Purchase orders
// ---------------------------------------------------------------------------

export const PURCHASE_ORDER_STATES = ['draft', 'sent', 'partially_received', 'received', 'cancelled'] as const

export const purchaseOrderSearchSchema = pageQuerySchema.extend({
  status: z.enum(PURCHASE_ORDER_STATES).optional(),
  supplierId: uuid.optional(),
  /** Order number or supplier name, partial. */
  q: z.string().trim().max(80).optional(),
  /** Open orders only: not cancelled and not yet fully delivered. The reorder screen's tab. */
  openOnly: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
})

/**
 * Raising an order.
 *
 * `branchId` is absent because the order is raised by someone standing in a branch, and the
 * goods will arrive there. There is no grant in the catalogue that says "may order stock into a
 * branch you do not work in".
 */
export const purchaseOrderCreateSchema = z
  .object({
    supplierId: uuid,
    /** Defaults to today. A purchase order may be dated ahead: nothing posts, it is a promise. */
    orderedOn: isoDate.optional(),
    expectedOn: isoDate.optional(),
    /** The purchase VAT type the order is quoted under. The rate is read back, never sent. */
    vatTypeId: uuid.nullish(),
    notes: z.string().trim().max(1000).optional(),
    lines: z.array(purchaseLineSchema).min(1, 'An order needs at least one line.').max(300),
  })
  .refine((input) => oneLinePerProduct(input.lines), {
    message: 'One line per product. Combine the quantities into a single line.',
    path: ['lines'],
  })

/**
 * Editing a draft. `lines`, when present, replaces the whole line set: a draft is still the
 * operator's own work, and "delete line 3, change the price on line 5" as two patches is two
 * audits for one correction and one window in which the order is neither the old nor the new.
 */
export const purchaseOrderPatchSchema = z
  .object({
    supplierId: uuid.optional(),
    orderedOn: isoDate.optional(),
    expectedOn: isoDate.nullish(),
    vatTypeId: uuid.nullish(),
    notes: z.string().trim().max(1000).nullish(),
    lines: z.array(purchaseLineSchema).min(1).max(300).optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), 'Send at least one field to change.')
  .refine((input) => (input.lines ? oneLinePerProduct(input.lines) : true), {
    message: 'One line per product. Combine the quantities into a single line.',
    path: ['lines'],
  })

/** Sending is a state change with no data of its own: an empty JSON body, deliberately explicit. */
export const purchaseOrderSendSchema = z.object({})

/**
 * Cancelling and closing both need a reason, and both keep the order and its number.
 *
 * A cancellation with no reason is indistinguishable from an accident, and the order may already
 * have been printed, emailed or quoted to the supplier. `purchase_orders_cancellation_is_attributed`
 * says the same thing in the database.
 */
export const purchaseOrderCancelSchema = z.object({
  reason: z.string().trim().min(3, 'Say why the order is cancelled.').max(300),
})

export const purchaseOrderCloseSchema = z.object({
  reason: z.string().trim().min(3, 'Say why the order is closed short.').max(300),
})

// ---------------------------------------------------------------------------
// Purchase invoices — the delivery and the payable, in one document
// ---------------------------------------------------------------------------

export const purchaseInvoiceSearchSchema = pageQuerySchema.extend({
  supplierId: uuid.optional(),
  poId: uuid.optional(),
  /** Invoice number, supplier reference or supplier name, partial. */
  q: z.string().trim().max(80).optional(),
  /** Unpaid payables only. Filters the payable, which is where that fact lives. */
  outstandingOnly: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
})

/**
 * Receiving goods against the supplier's invoice.
 *
 * `stockPosted` is not a field. Posting is what this endpoint does, and it either happens in this
 * transaction or the document does not exist. A client could not ask for an invoice that has not
 * put anything on the shelf, which is the point: an invoice with no line detail cannot post, and
 * the flag is written by the same statement that writes the movement rows.
 */
export const purchaseInvoiceCreateSchema = z
  .object({
    supplierId: uuid,
    /**
     * The order being delivered, when there is one. It is a reference, not a dependency: the
     * invoice posts what its own lines say and then marks the order's lines as invoiced, so a
     * short or over delivery is recorded rather than refused.
     */
    poId: uuid.optional(),
    /** Defaults to today. An earlier day is a backdate and needs `purchasing.backdate`. */
    issuedOn: isoDate.optional(),
    /** The supplier's own number for this paper, copied rather than re-issued. */
    supplierRef: z.string().trim().max(80).optional(),
    vatTypeId: uuid.nullish(),
    /** Header money-off, in currency. Line costs stay as printed. */
    discount: money.default('0'),
    /** Carriage. Added to the total and not taxed: the VAT is on the goods the paper prices. */
    freight: money.default('0'),
    notes: z.string().trim().max(1000).optional(),
    /** Payment terms override, in days from issue. Absent means the supplier's own terms. */
    termsDays: z.coerce.number().int().min(0).max(365).optional(),
    /** Only meaningful with an `issuedOn` earlier than today; required then. */
    backdateReason: z.string().trim().max(300).optional(),
    lines: z
      .array(purchaseLineSchema.extend({ /** The order line this delivery answers, when there is one. */ poLineId: uuid.optional() }))
      .min(1, 'An invoice with no line detail cannot post stock.')
      .max(300),
  })
  .refine((input) => oneLinePerProduct(input.lines), {
    message: 'One line per product. Combine the quantities into a single line.',
    path: ['lines'],
  })

// ---------------------------------------------------------------------------
// Payables and payments
// ---------------------------------------------------------------------------

export const supplierBillSearchSchema = pageQuerySchema.extend({
  supplierId: uuid.optional(),
  /**
   * `overdue` is a bucket the read derives from `due_on`, not a stored state: a bill becomes
   * overdue when the date passes rather than when somebody writes a row, so a stored copy of it
   * is only ever stale. See `v_payables_aging`.
   */
  status: z.enum(['open', 'part_paid', 'paid', 'overdue']).optional(),
  /** Bill number, supplier name or the supplier's own reference, partial. */
  q: z.string().trim().max(80).optional(),
})

/** A bill's payment history is a plain keyset page: no filters, newest first. */
export const billPaymentSearchSchema = pageQuerySchema

/** The ways money can leave the shop to a supplier. */
export const PAYMENT_METHODS = ['bank_transfer', 'card', 'mobile_money', 'cash'] as const

export const supplierPaymentCreateSchema = z.object({
  amount: money.refine((value) => Number(value) > 0, 'A payment has to be more than nothing.'),
  /**
   * `gift_card` and `store_credit` are absent, and the database agrees:
   * `supplier_payments_method_is_money_out` refuses them, because a gift card is money the shop
   * owes a customer and store credit has no balance anywhere in the schema.
   *
   * `cash` is accepted but does not touch a till's drawer: a supplier payment has no register in
   * the schema, and counting cash out of a shift nobody counted out of would break the drawer
   * silently. The change that adds a cash float for supplier payments is the change that links it.
   */
  method: z.enum(PAYMENT_METHODS),
  /** Defaults to today on the server. An earlier date needs `purchasing.backdate`. */
  paidOn: isoDate.optional(),
  /** The bank reference or cheque number, copied from the confirmation. */
  reference: z.string().trim().max(120).optional(),
  /** Only meaningful with a `paidOn` earlier than today; required then. */
  backdateReason: z.string().trim().max(300).optional(),
})

// ---------------------------------------------------------------------------
// Purchase returns
// ---------------------------------------------------------------------------

export const purchaseReturnSearchSchema = pageQuerySchema.extend({
  supplierId: uuid.optional(),
  invoiceId: uuid.optional(),
  q: z.string().trim().max(80).optional(),
})

/**
 * Sending goods back.
 *
 * The unit cost is not input here: it is read from the invoice the goods came back from, so a
 * return cannot invent a price higher than the one charged and pocket the difference. That is the
 * same rule the sale-return path applies by pricing the refund from the stored line in SQL.
 */
export const purchaseReturnCreateSchema = z
  .object({
    invoiceId: uuid,
    reason: z.string().trim().min(3, 'Say what is coming back and why.').max(300),
    lines: z
      .array(
        z.object({
          productId: uuid,
          quantity: typedQuantity,
          unitId: uuid.nullish(),
        }),
      )
      .min(1, 'A return needs at least one line.')
      .max(300),
  })
  .refine((input) => oneLinePerProduct(input.lines), {
    message: 'One line per product. Combine the quantities into a single line.',
    path: ['lines'],
  })

export type PurchaseOrderSearchQuery = z.infer<typeof purchaseOrderSearchSchema>
export type PurchaseOrderCreateInput = z.infer<typeof purchaseOrderCreateSchema>
export type PurchaseOrderPatchInput = z.infer<typeof purchaseOrderPatchSchema>
export type PurchaseOrderCancelInput = z.infer<typeof purchaseOrderCancelSchema>
export type PurchaseInvoiceSearchQuery = z.infer<typeof purchaseInvoiceSearchSchema>
export type PurchaseInvoiceCreateInput = z.infer<typeof purchaseInvoiceCreateSchema>
export type SupplierBillSearchQuery = z.infer<typeof supplierBillSearchSchema>
export type SupplierPaymentCreateInput = z.infer<typeof supplierPaymentCreateSchema>
export type PurchaseReturnSearchQuery = z.infer<typeof purchaseReturnSearchSchema>
export type PurchaseReturnCreateInput = z.infer<typeof purchaseReturnCreateSchema>
