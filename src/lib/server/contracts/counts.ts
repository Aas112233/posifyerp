import { z } from 'zod'
import { pageQuerySchema } from '../http/envelope'

/**
 * Stock counts and opening entries — the two writes the shelf screens make that no
 * other document covers.
 *
 * THE COUNT IS A SNAPSHOT, THE APPROVAL IS THE MOVEMENT
 *   Starting a count freezes what the book said (`expected_qty`) for one branch. Lines
 *   are entered freely while the sheet is open. Nothing moves until the sheet is
 *   approved — and approval posts every variance inside its own transaction. This is
 *   deliberately NOT the flat "save applies it" the mock screen had: an unreviewed
 *   recount silently rewrites the shelf, and the person who typed a digit is not
 *   necessarily the person accountable for the correction. `count_state` in the schema
 *   already describes the lifecycle; the endpoints now walk it.
 *
 * COUNTS ARRIVE AS THE OPERATOR TYPED THEM
 *   A count of "3 cartons" converts to 72 base units through the same `resolveUnit` as
 *   every other document. Accepting a pre-multiplied base figure here would put the
 *   conversion in the browser, and two converters (form and service) is how 48 becomes
 *   1152.
 */

const uuid = z.string().uuid()

export const countCreateSchema = z.object({
  /** Restrict the sheet to these categories — a shop counts the beverage room, not the chain. */
  categoryIds: z.array(uuid).max(50).optional(),
  notes: z.string().trim().max(500).optional(),
})
export type CountCreateInput = z.infer<typeof countCreateSchema>

export const countSearchSchema = pageQuerySchema.extend({
  state: z.enum(['in_progress', 'pending_approval', 'approved']).optional(),
})
export type CountSearchQuery = z.infer<typeof countSearchSchema>

export const countLineSchema = z.object({
  productId: uuid,
  /** What is physically there, in the unit named below (or the base unit when none). */
  counted: z.coerce
    .number()
    .refine((value) => Number.isFinite(value) && value >= 0, 'A count cannot be negative.')
    .refine((value) => value < 1_000_000, 'That count is too large to be a count.'),
  unitId: uuid.nullish(),
})
export type CountLineInput = z.infer<typeof countLineSchema>

/**
 * Opening stock for one product at the caller's branch. Quantity, not a document: an
 * opening is per product×branch and exists only where no stock row has ever been
 * written — the service refuses everywhere else, because "opening" a shelf that already
 * trades is indistinguishable from an adjustment typed by someone in a hurry.
 */
export const openingSchema = z.object({
  productId: uuid,
  quantity: z.coerce
    .number()
    .refine((value) => Number.isFinite(value) && value > 0, 'An opening quantity must be more than zero.'),
  unitId: uuid.nullish(),
})
export type OpeningInput = z.infer<typeof openingSchema>

// ---------------------------------------------------------------------------
// Transfer requests — the lifecycle the /inventory/requests screen needs
// ---------------------------------------------------------------------------

/**
 * Raising a transfer without moving anything: the origin approves and executes later.
 *
 * `plannedFor` may be in the FUTURE — that is the whole point of a request ("send it
 * when the truck runs") — while an executed transfer's date may never be, because the
 * movement is dated at approval. Quantities are checked against the origin's shelf only
 * when the request is approved, never here; a request is a wish, an approval is a
 * movement, and only movements get stock guards.
 */
export const transferRequestSchema = z
  .object({
    toBranchId: uuid,
    plannedFor: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.')
      .optional(),
    notes: z.string().trim().max(500).optional(),
    lines: z
      .array(
        z.object({
          productId: uuid,
          quantity: z.coerce
            .number()
            .refine((value) => Number.isFinite(value) && value > 0, 'A transfer line carries a positive quantity.')
            .refine((value) => value < 1_000_000, 'That quantity is too large.'),
          unitId: uuid.nullish(),
        }),
      )
      .min(1, 'Add at least one item to the request.')
      .max(200),
  })
  .refine(
    (input) => new Set(input.lines.map((line) => line.productId)).size === input.lines.length,
    { message: 'One line per product. Combine the quantities into a single line.', path: ['lines'] },
  )
export type TransferRequestInput = z.infer<typeof transferRequestSchema>

/** An approval or a refusal. A refusal with no reason is a dead request nobody can act on. */
export const transferDecisionSchema = z.object({
  reason: z.string().trim().min(3, 'Say why the request is refused.').max(200),
})
export type TransferDecisionInput = z.infer<typeof transferDecisionSchema>
