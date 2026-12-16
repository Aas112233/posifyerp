import { z } from 'zod'

import { pageQuerySchema } from '../http/envelope'

/**
 * The expense contracts.
 *
 * WHAT THE TABLE IS, AND THEREFORE WHAT THESE SCHEMAS ARE
 *   `expenses` is a flat ledger of money that left the till: `category text`, `description text`,
 *   `amount numeric(14,2) CHECK (amount > 0)`, `paid_from_account_id → accounts`, `spent_on date`,
 *   `staff_id`, `created_at`. That is the whole row. So there is deliberately no status, no
 *   reference, no approval transition and no branch here — the table has no column for any of them,
 *   and inventing one in a contract while the column does not exist is how a screen ends up filtering
 *   on a field that silently matches everything.
 *
 *   The consequence the operator has to be told, not shown a lie about: an expense belongs to the
 *   shop, not to a branch. The list this contract guards is therefore the whole shop's spending at
 *   every branch — the same thing `expenses-by-category` in the report engine already says.
 *
 * MONEY IS A STRING
 *   `amount` is `numeric(14,2)`, and a JavaScript number cannot be trusted to carry one
 *   (`AGENTS.md`, Money). The shape is the same `money` the products contract uses, so a client that
 *   builds one builds the other the same way.
 */

/** Digits and up to two decimals — the column's own scale, with no exponent and no sign. */
const money = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Send the amount as a decimal string, for example "250.00".')

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD date.')

/**
 * The widest window a totals figure is computed over.
 *
 * The same cap the reports use (`contracts/reports.ts`, MAX_PERIOD_DAYS), on purpose: an aggregate
 * over all of history is the one read that grows without limit, and two numbers for "how wide may a
 * period be" would eventually disagree.
 */
export const MAX_EXPENSE_WINDOW_DAYS = 366

const spanDays = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1

/**
 * `GET /api/v1/expenses`.
 *
 * The window is optional: without it this is a keyset page like every other list, and `LIMIT` is the
 * bound. `totals` only appears when BOTH ends are supplied, because a sum needs an interval to be
 * honest about — see the service.
 */
export const expenseSearchSchema = pageQuerySchema
  .extend({
    /** Partial match on category or description, applied in SQL — never on the page. */
    q: z.string().trim().max(80).optional(),
    /** Exact category, straight from the values the table already holds. */
    category: z.string().trim().max(80).optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
  })
  .refine(
    (query) => !query.from || !query.to || spanDays(query.from, query.to) <= MAX_EXPENSE_WINDOW_DAYS,
    {
      message: `A period can span at most ${MAX_EXPENSE_WINDOW_DAYS} days. Narrow the window and ask again.`,
      path: ['from'],
    },
  )

export type ExpenseSearchQuery = z.infer<typeof expenseSearchSchema>

export const expenseCreateSchema = z.object({
  /** Free text, because the column is free text. The service offers what already exists so spelling stays stable. */
  category: z.string().trim().min(1, 'Every expense needs a category — that is the only grouping the table can do.').max(80),
  description: z.string().trim().max(300).optional(),
  amount: money,
  /** Blank means today, computed on the server in the shop's timezone. */
  spentOn: isoDate.optional(),
  /** The cash or bank account the money left. Null when the paper does not say. */
  paidFromAccountId: z.string().uuid().nullish(),
})

export type ExpenseCreateInput = z.infer<typeof expenseCreateSchema>

/**
 * `PATCH /api/v1/expenses/:id`.
 *
 * Partial, and whole-field: `amount` replaces rather than adjusts. There is no delta vocabulary for
 * money here, because an amount that can be adjusted by a delta is a balance, and a balance belongs
 * in a journal entry, not in an expense row.
 */
export const expensePatchSchema = expenseCreateSchema.partial()

export type ExpensePatchInput = z.infer<typeof expensePatchSchema>
