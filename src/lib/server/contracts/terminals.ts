import { z } from 'zod'

/**
 * Counter configuration — the fields `/pos/setup` edits.
 *
 * The rules that matter live in the database (`0001`), and this file mirrors them only so a
 * refusal arrives as a 422 with a sentence instead of a 23514 with a constraint name:
 *
 *   paper_format        one of thermal_80 | thermal_58 | a4
 *   receipt_prefix      ^[A-Z0-9]{2,6}$, unique per till
 *   tax_rate            0..100        max_discount_percent 0..100
 *   hold_expiry_minutes >= 0          void_window_minutes  >= 0
 *   is_active AND require_approval    implies approval_pin_hash IS NOT NULL
 *
 * That last one is a business rule, not a format rule: a till that demands a manager's approval
 * but has no PIN to check is a till where every override silently succeeds.
 */

const PAPER_FORMATS = ['thermal_80', 'thermal_58', 'a4'] as const

const money = z.coerce.number().gte(0).lte(99_999_999)
const percent = z.coerce.number().gte(0).lte(100)
const minutes = z.coerce.number().int().gte(0).lte(60 * 24 * 30)

export const terminalCreateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  receiptPrefix: z
    .string()
    .trim()
    .regex(/^[A-Z0-9]{2,6}$/, 'Use 2 to 6 characters, A–Z or 0–9. This prefixes every receipt the till issues.'),
  paperFormat: z.enum(PAPER_FORMATS).optional(),
})

/** Every field is optional on its own; the service refuses a body that changes nothing. */
export const terminalUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    receiptPrefix: z.string().trim().regex(/^[A-Z0-9]{2,6}$/),
    isActive: z.boolean(),
    paperFormat: z.enum(PAPER_FORMATS),
    printOnSale: z.boolean(),
    showLogo: z.boolean(),
    showTin: z.boolean(),
    showTaxLines: z.boolean(),
    showItemCode: z.boolean(),
    showCashier: z.boolean(),
    showBarcode: z.boolean(),
    headerText: z.string().trim().max(300),
    footerText: z.string().trim().max(300),
    returnPolicy: z.string().trim().max(300),
    taxRate: percent,
    vatTypeId: z.string().uuid().nullish(),
    taxInclusive: z.boolean(),
    roundingIncrement: z.coerce.number().gte(0).lte(1000),
    quickAmounts: z.array(z.coerce.number().gte(0).lte(99_999_999)).max(8),
    defaultCustomerName: z.string().trim().min(1).max(80),
    requireShift: z.boolean(),
    requireCustomer: z.boolean(),
    customerAbove: money,
    allowDiscount: z.boolean(),
    maxDiscountPercent: percent,
    allowPriceChange: z.boolean(),
    allowNegativeStock: z.boolean(),
    enterAddsFirst: z.boolean(),
    clearSearchAfterAdd: z.boolean(),
    holdExpiryMinutes: minutes,
    requireApproval: z.boolean(),
    voidWindowMinutes: minutes,
    cashOutLimit: money,
  })
  .partial()

export const approvalPinSchema = z.object({
  /** Same shape the counter PIN uses: 4–12 digits, hashed and never stored in the clear. */
  pin: z.string().regex(/^\d{4,12}$/, 'An approval PIN is 4 to 12 digits.'),
})

export type TerminalCreateInput = z.infer<typeof terminalCreateSchema>
export type TerminalUpdateInput = z.infer<typeof terminalUpdateSchema>
