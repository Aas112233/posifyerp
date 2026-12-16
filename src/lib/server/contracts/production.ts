import { z } from 'zod'

import { pageQuerySchema } from '../http/envelope'

/**
 * Production orders: a finished good, the raw materials consumed to make it, the wastage between them.
 * Rules, and why the gross figure is the database's: docs/production-orders.md
 *
 * WHAT THE BODY CANNOT SAY
 *   No `branchId` — the location is the session's, as in every stock document. No cost on any line: the
 *   schema has nowhere honest to put a valuation and this module is not the place to invent one. No
 *   `grossQuantity`, which is the interesting absence: the operator states the net need and the loss, and
 *   `production_order_lines.gross_quantity` is a Postgres generated column, so what leaves the shelf is
 *   computed once, in the row, by whoever owns the number.
 *
 * QUANTITIES ARE TEXT HERE, NUMBERS NOWHERE
 *   Same choice as the batch register and the stock line editor: `numeric(14,3)` holds three decimals, and a
 *   value that has already been through a float cannot be shown back exactly as it was typed. The service
 *   converts a typed unit to base units with the shared `resolveUnit`/`toBaseQuantity` pair, which is where
 *   every other stock document does it.
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u, 'Use YYYY-MM-DD.')

const baseQuantity = z
  .string()
  .trim()
  .regex(/^\d{1,11}(\.\d{1,3})?$/u, 'A quantity is digits with up to three decimals.')
  .refine((value) => Number(value) > 0, 'A quantity has to be more than zero.')

/** Two decimals is enough to state a loss, and `numeric(5,2)` is what the column holds. */
const wastagePercent = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,2})?$/u, 'Wastage is a percentage with up to two decimals.')
  .refine((value) => Number(value) <= 100, 'Wastage over 100% means the shelf pays more than twice the net need — check the figure.')

export const PRODUCTION_STATES = ['pending', 'approved', 'declined'] as const
export type ProductionOrderState = (typeof PRODUCTION_STATES)[number]

export const productionLineSchema = z.object({
  productId: z.uuid(),
  /** The net need, in the unit named below (base units when no unit is named). */
  quantity: baseQuantity,
  /** Loss on this material alone. Absent means 0, so a run with no waste does not type it per line. */
  wastagePercent: wastagePercent.optional(),
  /** A pack the product is stocked in. Resolved against `product_units`, refused if it is not one. */
  unitId: z.uuid().optional(),
})

export type ProductionLineInput = z.infer<typeof productionLineSchema>

export const productionOrderCreateSchema = z
  .object({
    productId: z.uuid(),
    quantity: baseQuantity,
    producedOn: isoDate,
    note: z.string().trim().max(300).optional(),
    /** Only meaningful with a `producedOn` earlier than today, and required then: see the service. */
    backdateReason: z.string().trim().max(300).optional(),
    lines: z.array(productionLineSchema).min(1, 'An order with no materials would put goods on the shelf for nothing.').max(200),
  })
  .superRefine((order, ctx) => {
    const seen = new Set<string>()
    order.lines.forEach((line, index) => {
      if (line.productId === order.productId) {
        ctx.addIssue({
          code: 'custom',
          path: ['lines', index, 'productId'],
          message: 'A product cannot be an ingredient of itself. That run would consume the goods it is making.',
        })
      }
      if (seen.has(line.productId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['lines', index, 'productId'],
          message: 'This material is already on the order. Combine the quantities into one line.',
        })
      }
      seen.add(line.productId)
    })
  })

export type ProductionOrderCreateInput = z.infer<typeof productionOrderCreateSchema>

export const productionOrderSearchSchema = pageQuerySchema.extend({
  /** Reference, finished-good name or SKU, partial. */
  q: z.string().trim().max(80).optional(),
  state: z.enum(PRODUCTION_STATES).optional(),
})

export type ProductionOrderSearchQuery = z.infer<typeof productionOrderSearchSchema>

/** A refusal needs a reason; an approval needs nothing, because the order above it says what was posted. */
export const productionDecisionSchema = z.object({
  reason: z.string().trim().max(300).optional(),
})

export type ProductionDecisionInput = z.infer<typeof productionDecisionSchema>
