import { z } from 'zod'

import { pageQuerySchema } from '../http/envelope'
import { ACCOUNT_TYPES } from './accounts'

/**
 * The two accounting reads: one account's ledger, and the trial balance.
 *
 * WHY BOTH NAME A DATE IN THE QUERY STRING
 *   A balance is not a fact about a row, it is a fact about a row set as of a moment. `accounts` stores
 *   no balance, and this module refuses to imply one exists: every request that wants a figure has to say
 *   which window or which as-of date it is true for. That also makes the two requests honest about their
 *   cost — the ledger's aggregate is over a bounded window, and the trial balance's is over everything up
 *   to a date, which is what a trial balance IS and why it is a statement screen rather than a list.
 *
 * WHY THE WINDOW HAS A CEILING
 *   The same 366-day cap the reports engine uses (`contracts/reports.ts`, and `MAX_JOURNAL_WINDOW_DAYS`
 *   for the journals list). Two figures for "how wide may a period be" would eventually disagree, and a
 *   ledger over all of history is the read that grows without limit while the operator waits.
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD date.')

export const MAX_LEDGER_WINDOW_DAYS = 366

const spanDays = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1

/**
 * `GET /api/v1/accounts/:id/ledger?from=&to=`.
 *
 * `from` and `to` are REQUIRED rather than defaulted: an omitted window would mean "every line this
 * account has ever posted", and a screen that renders that without saying so is the full-history read
 * this repository refuses. The ledger screen sends a month to date and prints the dates it used.
 */
export const ledgerSearchSchema = pageQuerySchema
  .extend({
    from: isoDate,
    to: isoDate,
  })
  .refine((query) => query.from <= query.to, { message: 'The window starts after it ends.', path: ['from'] })
  .refine((query) => spanDays(query.from, query.to) <= MAX_LEDGER_WINDOW_DAYS, {
    message: `A ledger window can span at most ${MAX_LEDGER_WINDOW_DAYS} days.`,
    path: ['from'],
  })

export type LedgerSearchQuery = z.infer<typeof ledgerSearchSchema>

/** `GET /api/v1/trial-balance?asOf=` — one column of figures, true as of one day. */
export const trialBalanceSearchSchema = z.object({
  asOf: isoDate.optional(),
  type: z.enum(ACCOUNT_TYPES).optional(),
  q: z.string().trim().max(60).optional(),
})

export type TrialBalanceSearchQuery = z.infer<typeof trialBalanceSearchSchema>
