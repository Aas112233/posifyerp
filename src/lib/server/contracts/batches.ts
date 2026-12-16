import { z } from 'zod'

import { pageQuerySchema } from '../http/envelope'

/**
 * Production batches: `product_batches (product_id, branch_id, batch_no, expires_on, quantity)`.
 * Rules and the reason there is no recipe step: docs/production-batches.md
 *
 * WHAT THE FORM CANNOT SEND
 *   No `branchId` — the location is the session's, like every other stock document. No cost: the table has
 *   no value column and this module's own note explains why batch costing is an accounting decision. No
 *   `note`: the table has none, and a field that goes nowhere is a field that lies.
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u, 'Use a YYYY-MM-DD date.')

/**
 * A batch size, as typed.
 *
 * Kept as text rather than coerced to a number for the same reason the stock line editor keeps the
 * operator's own characters: `numeric(14,3)` can hold three decimals and no more, and a value that has
 * already passed through a float cannot be shown back exactly as it was written. Nothing multiplies this
 * number in JavaScript — there is no unit column on the table, so it is base units or nothing.
 */
const batchQuantity = z
  .string()
  .trim()
  .regex(/^\d{1,11}(\.\d{1,3})?$/u, 'A batch quantity is digits with up to three decimals.')
  .refine((value) => Number(value) > 0, 'A batch has to contain something. A batch of zero is a row that reconciles with nothing.')

export const BATCH_STATES = ['expired', 'soon', 'later', 'none'] as const
export type BatchState = (typeof BATCH_STATES)[number]

export const batchCreateSchema = z.object({
  productId: z.uuid(),
  /** The number printed on the label. Unique per product per location, which is what makes it useful. */
  batchNo: z.string().trim().min(2, 'A batch number two characters long is not distinguishable from a typo.').max(60),
  quantity: batchQuantity,
  /** The day it was made. Defaults to today on the form, never on the request, so a stale dialog cannot silently date itself. */
  producedOn: isoDate,
  /** Absent means the product has no expiry — a spice, a bottle of water sealed for years. */
  expiresOn: isoDate.optional(),
})

// Deliberately missing: a check that `expiresOn` is not before `producedOn`.
//
// It looks like an obvious integrity rule, and it broke the first useful case. Batches are registered after
// the fact — the carton is found at the back of the shelf, made last week, off yesterday — and refusing that
// row keeps the one thing this screen exists to show out of the list. An operator told the date pair is
// impossible answers by moving the production date, which is the lie the register cannot recover from. A
// batch dated made-today-gone-yesterday is at worst an odd label, and it still reads `expired` truthfully.

export type BatchCreateInput = z.infer<typeof batchCreateSchema>

export const batchSearchSchema = pageQuerySchema.extend({
  /** Batch number, product name or SKU, partial. Matched in the database, not in a render path. */
  q: z.string().trim().max(80).optional(),
  /** One of the four buckets the list's tabs and the row's badge both read. */
  state: z.enum(BATCH_STATES).optional(),
})

export type BatchSearchQuery = z.infer<typeof batchSearchSchema>
