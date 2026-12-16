import { z } from 'zod'

import { pageQuerySchema } from '../http/envelope'

/**
 * Gift cards: `gift_cards (code, balance, customer_id, active)` and its append-only ledger.
 * Rules, and the operation this module refuses to offer: docs/gift-cards.md
 *
 * MONEY IS TEXT HERE, EVERYWHERE
 *   A gift card balance is money a customer paid for, so no figure in this file passes through a float: the
 *   decimal text is validated and handed to Postgres, which owns the arithmetic and the rounding. Two decimals
 *   because the column is `numeric(14,2)` — a third would be silently rounded by the database, which is the
 *   one failure mode a money field must not have.
 */

const money = (label: string) =>
  z
    .string()
    .trim()
    .regex(/^\d{1,11}(\.\d{1,2})?$/u, `${label} is an amount with up to two decimals.`)
    .refine((value) => Number(value) > 0, `${label} has to be more than zero.`)

/** Signed: an adjustment can give or take. Zero is refused because a zero entry would be history with no event. */
const signedMoney = z
  .string()
  .trim()
  .regex(/^[+-]?\d{1,11}(\.\d{1,2})?$/u, 'An adjustment is an amount with up to two decimals, optionally signed.')
  .refine((value) => Number(value) !== 0, 'An adjustment of zero changes nothing. Leave the ledger alone.')

/** A code is typed from the card in the customer's hand, so it has to survive being read off the plastic. */
const cardCode = z
  .string()
  .trim()
  .regex(/^[0-9A-Za-z][0-9A-Za-z-]{3,31}$/u, 'A card code is 4–32 characters: digits, letters and dashes, starting with a letter or digit.')

export const giftCardIssueSchema = z.object({
  code: cardCode,
  amount: money('An opening amount'),
  /** Absent means an unassigned card — a card sold over the counter with no account behind it. */
  customerId: z.uuid().optional(),
  note: z.string().trim().max(300).optional(),
})

export type GiftCardIssueInput = z.infer<typeof giftCardIssueSchema>

export const giftCardTopUpSchema = z.object({
  amount: money('A top-up'),
  note: z.string().trim().max(300).optional(),
})

export type GiftCardTopUpInput = z.infer<typeof giftCardTopUpSchema>

export const giftCardAdjustmentSchema = z.object({
  amount: signedMoney,
  reason: z
    .string()
    .trim()
    .min(3, 'Say why stored value is being corrected. A balance that moves without a sentence cannot be answered later.')
    .max(300),
})

export type GiftCardAdjustmentInput = z.infer<typeof giftCardAdjustmentSchema>

export const giftCardActiveSchema = z.object({ active: z.boolean() })
export type GiftCardActiveInput = z.infer<typeof giftCardActiveSchema>

export const GIFT_CARD_STATES = ['active', 'frozen'] as const
export type GiftCardState = (typeof GIFT_CARD_STATES)[number]

export const giftCardSearchSchema = pageQuerySchema.extend({
  /** Card code or the holder's name, partial. */
  q: z.string().trim().max(80).optional(),
  /**
   * Exact code, for the counter: `sale_payments` needs a card id and the cashier is handed a number.
   * It is a separate parameter rather than a second endpoint so there is one shape for a card in the app.
   */
  code: cardCode.optional(),
  state: z.enum(GIFT_CARD_STATES).optional(),
})

export type GiftCardSearchQuery = z.infer<typeof giftCardSearchSchema>
