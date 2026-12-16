import { z } from 'zod'

import { pageQuerySchema } from '../http/envelope'

/**
 * Owner's money: `owner_loans (kind in|out|loan, amount numeric(14,2), note, on_date)`.
 * Rules and limits: docs/accounting-owner-loans.md
 *
 * No amount CHECK exists on the table, so a negative would be stored. It is refused here because `kind`
 * already carries the direction — a signed 'out' row is one fact with two answers, and the sign is the one
 * a total would silently disagree with.
 */
const money = z
  .string()
  .trim()
  .regex(
    /^\d{1,12}(\.\d{1,2})?$/u,
    'Amounts are digits with up to two decimals, and no sign: choose the kind instead.',
  )
  .refine((value) => !/^0+(\.0+)?$/u.test(value), 'The amount has to be more than zero.')

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u, 'Use a YYYY-MM-DD date.')

export const OWNER_LOAN_KINDS = ['in', 'out', 'loan'] as const
export type OwnerLoanKind = (typeof OWNER_LOAN_KINDS)[number]

/** The three kinds, worded the way the operator words them. `'loan'` is left ambiguous on purpose. */
export const OWNER_LOAN_LABEL: Record<OwnerLoanKind, string> = {
  in: 'Owner paid in',
  out: 'Owner took out',
  loan: 'Owner loan',
}

export const ownerLoanCreateSchema = z.object({
  kind: z.enum(OWNER_LOAN_KINDS),
  amount: money,
  onDate: day,
  note: z.string().trim().max(300).optional(),
})

export type OwnerLoanCreateInput = z.infer<typeof ownerLoanCreateSchema>

export const MAX_LOAN_WINDOW_DAYS = 366

export const ownerLoanSearchSchema = pageQuerySchema
  .extend({ from: day.optional(), to: day.optional() })
  .refine(
    (value) => !value.from || !value.to || Date.parse(value.to) - Date.parse(value.from) <= MAX_LOAN_WINDOW_DAYS * 86_400_000,
    { message: `An owner's-account window can span at most ${MAX_LOAN_WINDOW_DAYS} days.`, path: ['from'] },
  )

export type OwnerLoanSearchQuery = z.infer<typeof ownerLoanSearchSchema>
