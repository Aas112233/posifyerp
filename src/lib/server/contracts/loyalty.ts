import { z } from 'zod'

import { pageQuerySchema } from '../http/envelope'

/**
 * Loyalty: `loyalty_entries (customer_id, kind, points, points_after, reason)` and the materialised
 * `customers.loyalty_points`. Why nothing is awarded automatically here: docs/loyalty.md
 */

/**
 * Signed whole points, kept as text so no value reaches an `integer` column through a float. Points are not
 * money, and this is not the money rule applied for effect — `numeric(14,2)` on a product's per-unit award is
 * deliberately not what a member's balance is: award rules may be fractional, balances may not.
 */
const signedPoints = z
  .string()
  .trim()
  .regex(/^[+-]?\d{1,9}$/u, 'Points are whole numbers.')
  .refine((value) => Number(value) !== 0, 'A movement of zero points changes nothing. Leave the ledger alone.')

export const LOYALTY_KINDS = ['earn', 'redeem', 'adjustment'] as const
export type LoyaltyKind = (typeof LOYALTY_KINDS)[number]

/**
 * `expire`, `earn_reversal` and `redeem_reversal` are legal in the database and absent from this enum on
 * purpose: expiry needs a schedule the shop has not set, and the reversals belong to sale voids, which write
 * no loyalty rows at all yet. A reversal typed by hand would be an adjustment under a misleading name.
 */
export const loyaltyMovementSchema = z
  .object({
    customerId: z.uuid(),
    kind: z.enum(LOYALTY_KINDS),
    points: signedPoints,
    reason: z
      .string()
      .trim()
      .min(3, 'Say what the points were for. They are value the shop invents, so an unexplained movement cannot be answered later.')
      .max(300),
  })
  .superRefine((movement, context) => {
    const value = Number(movement.points)
    // The sign is part of what `kind` means, not a detail: a report that totals the `redeem` rows is wrong
    // forever if one of them was filed as +200.
    if (movement.kind === 'earn' && value < 0) {
      context.addIssue({ code: 'custom', path: ['points'], message: 'Awarded points are given, not taken. Use a correction to remove points.' })
    }
    if (movement.kind === 'redeem' && value > 0) {
      context.addIssue({ code: 'custom', path: ['points'], message: 'A redemption takes points away, so it is negative — for example -200.' })
    }
  })

export type LoyaltyMovementInput = z.infer<typeof loyaltyMovementSchema>

export const LOYALTY_STATES = ['holding', 'empty'] as const
export type LoyaltyState = (typeof LOYALTY_STATES)[number]

export const loyaltySearchSchema = pageQuerySchema.extend({
  /** Member name or phone, partial — the same two things a counter identifies a person by. */
  q: z.string().trim().max(80).optional(),
  state: z.enum(LOYALTY_STATES).optional(),
})

export type LoyaltySearchQuery = z.infer<typeof loyaltySearchSchema>
