import { z } from 'zod'
import { pageQuerySchema } from '../http/envelope'

// The inventory contracts.
//
// WHAT IS NOT IN THEM
//   No `branchId` on a stock read or on an adjustment, and no `fromBranchId` on a
//   transfer. The branch a member may read and the branch they may ship stock OUT
//   of are both facts about the session, decided by `app_sessions`. A body field
//   naming them is how one shop's operator moves another shop's stock — and unlike
//   reading the wrong takings, that changes a number someone has to reconcile.
//   A transfer's DESTINATION is the one exception: the whole point of a transfer is
//   to name a branch that is not yours, so `toBranchId` is required input and is
//   checked to be a real, different branch.
//
// NO MONEY APPEARS HERE
//   An adjustment and a transfer carry quantity, not value. Valuation is a
//   separate concern with its own columns (see the note above `stock_levels`), and
//   accepting a cost on these lines would be inventing it in the request.
//
// QUANTITY IS A NUMBER, REFERENCE IS NOT
//   `numeric(14,3)` quantities arrive as numbers and are posted as strings to the
//   driver; the conversion happens once, in the service, where the unit fraction is
//   applied. Money in this codebase is always a string, but a quantity is a count of
//   things, and the client already sends one for a sale line.

/** `YYYY-MM-DD`. The business day the document belongs to, not the instant it was keyed. */
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.')

/**
 * A quantity the operator typed, in the unit they typed it in.
 *
 * `unitId` is resolved against `product_units` for THAT product, so "2 cartons" of a
 * product that is not stocked in cartons is a 422 rather than a silent 24× error.
 * Omitted means the product's base unit, which is what the column stores.
 */
const typedQuantity = z.object({
  productId: z.string().uuid(),
  unitId: z.string().uuid().nullish(),
})

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export const stockSearchSchema = pageQuerySchema.extend({
  /** Product name or SKU, partial. Matched in the database, not in a render path. */
  q: z.string().trim().max(80).optional(),
  /**
   * Only rows at or below their reorder point. A string in the query, so it is
   * parsed as one — `z.coerce.boolean()` would read "false" as true.
   */
  lowOnly: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
})

export const movementSearchSchema = pageQuerySchema.extend({
  productId: z.string().uuid().optional(),
  type: z
    .enum([
      'sale',
      'purchase',
      'adjustment',
      'transfer_in',
      'transfer_out',
      'return',
      'production_in',
      'production_out',
      // 0013: a shelf opened, or a variance posted by an approved count sheet.
      'opening',
      'count',
    ])
    .optional(),
  /** Inclusive lower bound on `occurred_at`, as a calendar day. */
  from: isoDate.optional(),
  /** Inclusive upper bound. A report that asks for "to Tuesday" means Tuesday. */
  to: isoDate.optional(),
})

export const adjustmentSearchSchema = pageQuerySchema.extend({
  state: z.enum(['draft', 'pending', 'approved', 'declined']).optional(),
})

export const transferSearchSchema = pageQuerySchema.extend({
  state: z.enum(['draft', 'requested', 'approved', 'shipped', 'received', 'declined']).optional(),
})

export type StockSearchQuery = z.infer<typeof stockSearchSchema>
export type MovementSearchQuery = z.infer<typeof movementSearchSchema>
export type AdjustmentSearchQuery = z.infer<typeof adjustmentSearchSchema>
export type TransferSearchQuery = z.infer<typeof transferSearchSchema>

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/**
 * One line per product, enforced here rather than in SQL.
 *
 * `stock_adjustment_lines` has no unique constraint, so two rows for one product
 * would be accepted by the database and then post twice — and worse, the
 * "is there enough to remove?" check would see each line against the same starting
 * balance, exactly the race the transfer writer documents. Refusing the second line
 * with a field-level 422 is the friendlier of the two answers; aggregating them
 * silently would hide that the operator said two different things about one product.
 */
const adjustmentLineSchema = typedQuantity.extend({
  /**
   * Signed, and never zero: the sign is the direction, so a separate "direction"
   * field could contradict it and one of the two would win arbitrarily.
   */
  quantityChange: z.coerce
    .number()
    .refine((value) => Number.isFinite(value) && value !== 0, 'A change of zero is not an adjustment.')
    .refine((value) => Math.abs(value) < 1_000_000, 'That quantity is too large.'),
})

export const adjustmentCreateSchema = z
  .object({
    /** Defaults to today on the server. Earlier than today is a backdate. */
    adjustedOn: isoDate.optional(),
    /** Required, and stored on the header: an unattributed correction is indistinguishable from theft. */
    reason: z.string().trim().min(3, 'Say why this adjustment was made.').max(200),
    /** Only meaningful with a past `adjustedOn`; required then, ignored otherwise. */
    backdateReason: z.string().trim().max(200).optional(),
    lines: z.array(adjustmentLineSchema).min(1, 'An adjustment needs at least one line.').max(200),
  })
  .refine(
    (input) => new Set(input.lines.map((line) => line.productId)).size === input.lines.length,
    { message: 'One line per product. Combine the quantities into a single line.', path: ['lines'] },
  )

export const adjustmentDecisionSchema = z.object({
  /** Stored on the header beside the approver's id. */
  reason: z.string().trim().max(200).optional(),
})

/**
 * A transfer: out of the caller's branch, into a named one.
 *
 * Quantities are positive — the direction is the document, not the sign. A negative
 * line here would be a second way to express "send stock backwards", and the two
 * legs of a transfer are already the mechanism.
 */
export const transferCreateSchema = z
  .object({
    toBranchId: z.string().uuid(),
    /** Defaults to today. A past date needs `inventory.backdate`, same as an adjustment. */
    transferredOn: isoDate.optional(),
    /** Free text from the transfer form: vehicle, handler, delivery window. */
    notes: z.string().trim().max(500).optional(),
    lines: z
      .array(
        typedQuantity.extend({
          quantity: z.coerce.number().gt(0, 'A transfer line carries a positive quantity.').lt(1_000_000),
        }),
      )
      .min(1, 'Add at least one item to transfer.')
      .max(200),
  })
  .refine(
    (input) => new Set(input.lines.map((line) => line.productId)).size === input.lines.length,
    { message: 'One line per product. Combine the quantities into a single line.', path: ['lines'] },
  )

export type AdjustmentCreateInput = z.infer<typeof adjustmentCreateSchema>
export type AdjustmentDecisionInput = z.infer<typeof adjustmentDecisionSchema>
export type TransferCreateInput = z.infer<typeof transferCreateSchema>

// ---------------------------------------------------------------------------
// The picker behind a stock document's lines
// ---------------------------------------------------------------------------

/**
 * `GET /api/v1/inventory/products` — what a transfer, adjustment, count or opening may be about.
 *
 * WHY A SEPARATE READ FROM THE CATALOG AND THE TILL
 *   A Stock Keeper holds `inventory.view` and `inventory.adjust` and neither `products.view` (which
 *   would hand them the cost column) nor `pos.access` (the till's own catalog). Without a read on a
 *   grant they hold, the role that raises every stock document has no way to name a product on one.
 *
 * WHY THERE IS NO CURSOR
 *   Same reasoning the till gives: a picker narrows its search, it does not page through a catalog.
 *   `limit` bounds the read and `hasMore` is the instruction to type another letter. The cap is
 *   deliberately smaller than `PAGE_SIZE.max`, because nothing here is a list to browse.
 */
export const stockProductSearchSchema = z.object({
  /** Name or SKU partial, barcode exact — the same three ways a barcode gun and a typist agree. */
  q: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
})

export type StockProductSearchQuery = z.infer<typeof stockProductSearchSchema>
