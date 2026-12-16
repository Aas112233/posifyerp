import { z } from 'zod'

/**
 * What the counter may ask the server for.
 *
 * Both schemas here are READ contracts: they carry search terms and limits, never
 * identifiers the server could derive itself. A till that could ask for another branch's
 * stock would not have a bug, it would have a second branch's inventory to sell from, so
 * the branch comes from the session and is not a parameter at all.
 */

const uuid = z.string().uuid()

export const tillContextSchema = z.object({
  /** Ask about one terminal explicitly. Omit it and the caller gets every active terminal
   *  on their branch plus whichever register is already open — which is what a till does
   *  when it boots and the cashier has not chosen anything yet. */
  terminalId: uuid.optional(),
})

export const tillCatalogSchema = z.object({
  /** Name, SKU or barcode fragment. Minimum two characters: a one-letter search over a real
   *  catalogue returns a wall of rows and teaches the cashier to type more anyway. */
  q: z.string().trim().min(2).max(60).optional(),
  /** Exact barcode, the scanner path. Checked first, because a scanner firing on a search box
   *  that still holds yesterday's text must not turn into a fuzzy match. */
  barcode: z.string().trim().min(3).max(64).optional(),
  category: uuid.optional(),
  /** A till usually hides items it cannot sell, but the "sell it anyway, the count is wrong"
   *  flow needs them visible, so this is the caller's question rather than a server opinion.
   *  A query parameter is a string; `z.coerce.boolean()` would read "false" as true, so the
   *  two literal words are parsed and mapped — the idiom `inventory.ts` already uses. */
  includeOutOfStock: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .default(false),
  limit: z.coerce.number().int().min(1).max(100).default(30),
})
  .refine((query) => query.q !== undefined || query.barcode !== undefined || query.category !== undefined, {
    // Not laziness: an unfiltered catalogue is a full-table read the counter performs on every
    // keystroke-clear, and a POS that loads the whole catalogue to draw a keypad is how a
    // 40 MB laptop freezes at 19:00.
    message: 'Search the till catalogue with q, barcode or category.',
  })

export type TillContextQuery = z.infer<typeof tillContextSchema>
export type TillCatalogQuery = z.infer<typeof tillCatalogSchema>

/** Counter sign-in. Accepted shape only — the credential rules live with the credential. */
export const posSignInSchema = z.object({
  terminalId: uuid,
  /** `pos_user_id`, the code printed on the staff card. Deliberately a string: "0042" is a
   *  different code from "42" and a numeric coercion would make them the same person. */
  identifier: z.string().trim().min(2).max(32),
  pin: z.string().regex(/^\d{4,8}$/, 'The counter PIN is 4 to 8 digits.'),
})

export type PosSignInInput = z.infer<typeof posSignInSchema>

// ---------------------------------------------------------------------------
// Shift and drawer writes
// ---------------------------------------------------------------------------

/** Money is a decimal string on both sides of the wire: a JS number is how a drawer gains a cent. */
const money = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Send the amount as a decimal string, for example "250.00".')

export const shiftOpenSchema = z.object({
  terminalId: uuid,
  floatAmount: money,
  /** Optional drawer label. Falls back to the terminal's own name. */
  name: z.string().trim().min(1).max(60).optional(),
})

export const shiftCloseSchema = z.object({
  registerId: uuid,
  countedCash: money,
  note: z.string().trim().max(500).optional(),
})

export const cashMovementSchema = z.object({
  registerId: uuid,
  direction: z.enum(['in', 'out']),
  amount: money.refine((value) => /[1-9]/.test(value), 'The amount must be more than zero.'),
  /** Required and not defaulted: a move with no reason is the entry an auditor asks about. */
  reason: z.string().trim().min(3).max(200),
})

export const cashMovementSearchSchema = z.object({
  registerId: uuid,
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(2048).optional(),
})

export type ShiftOpenInput = z.infer<typeof shiftOpenSchema>
export type ShiftCloseInput = z.infer<typeof shiftCloseSchema>
export type CashMovementInput = z.infer<typeof cashMovementSchema>
export const tillDaySchema = z.object({
  /** Omitted means today, in the database's own date — the till's clock is not the authority. */
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-10.')
    .optional(),
})

export type TillDayQuery = z.infer<typeof tillDaySchema>

export type CashMovementQuery = z.infer<typeof cashMovementSearchSchema>
