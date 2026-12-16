import { z } from 'zod'

import { pageQuerySchema } from '../http/envelope'

/**
 * Manual journal entries — the general ledger's write path.
 *
 * WHAT THE TABLES ARE
 *   `journal_entries (id, entry_no text UNIQUE, period_id → fiscal_periods, description text NOT NULL,
 *   posted_by → staff, posted_at timestamptz, reversed_entry_id → journal_entries, posted_on date)`
 *   and `journal_lines (id, entry_id → journal_entries ON DELETE CASCADE, account_id → accounts,
 *   debit numeric(14,2) DEFAULT 0, credit numeric(14,2) DEFAULT 0, CHECK (debit >= 0 AND credit >= 0
 *   AND (debit = 0 OR credit = 0)))`.
 *
 *   Two facts follow from that shape and are enforced here rather than decorated around:
 *
 *   1. **An entry has no branch.** Unlike stock and sales documents, `journal_entries` carries no
 *      `branch_id`. A journal entry is the shop's book, not one branch's, so nothing in this module
 *      filters or stamps a branch. The branch still decides *who may write* (the session's role) and
 *      *which accounting period gates the date* (the same predicate sales, returns, purchases and
 *      expenses use), and that is all it can honestly be used for.
 *   2. **A line is one-sided, so a line is never a float and never both sides.** The CHECK above
 *      already forbids a line carrying a debit and a credit at once; these schemas refuse a line
 *      that names both, because the database would catch it but the error message would be a
 *      constraint name.
 *
 * WHY BALANCE IS CHECKED IN THE DATABASE
 *   Debits must equal credits. Summing decimal strings in JavaScript is the exact mistake `AGENTS.md`
 *   opens with, and `Number()` on `numeric(14,2)` is only safe by luck. So the service hands
 *   Postgres the whole line set as `numeric` and asks it the question in one statement, before any
 *   document number is allocated. The contract therefore does not sum anything — it can check shape,
 *   not arithmetic.
 *
 * WHY THERE IS NO PATCH
 *   `journal_entries` has no status, no `voided_at`, no `edited_at` — the only transition the table
 *   can express is `reversed_entry_id`. So a wrong entry is answered by a reversing entry, which
 *   leaves both the mistake and its correction on the record. An edit endpoint would need a column
 *   that does not exist, and a silent UPDATE on the accounting record is the one thing this
 *   repository refuses elsewhere too (retention never touches `journal_lines`).
 */

/** Digits and up to two decimals — `numeric(14,2)`'s own scale, with no exponent and no sign. */
const money = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Send the amount as a decimal string, for example "250.00".')

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD date.')

const isZero = (value: string) => /^0+(\.0+)?$/.test(value.trim())

/** Widest window a journals search may be narrowed to — the reports engine's own cap. */
export const MAX_JOURNAL_WINDOW_DAYS = 366

const spanDays = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1

/**
 * `GET /api/v1/journal-entries`.
 *
 * Without `from`/`to` this is a keyset page ordered by the newest paper, and `LIMIT` is the bound:
 * there is no total and no per-request sum over every entry the shop has ever posted.
 */
export const journalSearchSchema = pageQuerySchema
  .extend({
    /** Entry number or description, matched in SQL. */
    q: z.string().trim().max(80).optional(),
    /** Entries that touch this account — the ledger's "show me the postings" link. */
    accountId: z.string().uuid().optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    /** `reversed` = only entries somebody has already corrected; `open` = everything else. */
    state: z.enum(['all', 'reversed', 'reversal', 'open']).optional(),
  })
  .refine(
    (query) => !query.from || !query.to || spanDays(query.from, query.to) <= MAX_JOURNAL_WINDOW_DAYS,
    {
      message: `A journals window can span at most ${MAX_JOURNAL_WINDOW_DAYS} days. Narrow it and ask again.`,
      path: ['from'],
    },
  )

export type JournalSearchQuery = z.infer<typeof journalSearchSchema>

/**
 * One line of an entry.
 *
 * Exactly one of `debit` / `credit`, and non-zero: a zero line changes nothing and a both-sides line
 * the database will reject anyway. Absent or null means "this line is not on that side", so a client
 * can send the field it did fill in and leave the other out.
 */
export const journalLineSchema = z
  .object({
    accountId: z.string().uuid(),
    debit: money.nullish(),
    credit: money.nullish(),
  })
  .superRefine((line, ctx) => {
    const sides = (['debit', 'credit'] as const).filter((side) => line[side] !== undefined && line[side] !== null)
    if (sides.length === 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'Every line needs an amount on one side — debit or credit.',
        path: ['debit'],
      })
      return
    }
    if (sides.length > 1) {
      ctx.addIssue({
        code: 'custom',
        message: 'A line is a debit or a credit, never both. Split it into two lines.',
        path: ['credit'],
      })
      return
    }
    if (isZero(line[sides[0]] as string)) {
      ctx.addIssue({
        code: 'custom',
        message: 'A zero line posts nothing. Remove it.',
        path: [sides[0]],
      })
    }
  })

export type JournalLineInput = z.infer<typeof journalLineSchema>

export const journalCreateSchema = z.object({
  description: z
    .string()
    .trim()
    .min(3, 'Say what the entry is for — this is the sentence an audit reads instead of asking you.')
    .max(300),
  /** The day the entry lands in. Blank means today, on the server, in the shop's own timezone. */
  postedOn: isoDate.optional(),
  /**
   * Required in words when `postedOn` is earlier than today, because that is when the entry changes a
   * figure somebody may already have reported. Stored in the audit row: `journal_entries` has no
   * backdate column and this module does not invent one.
   */
  backdateReason: z.string().trim().min(3).max(300).optional(),
  lines: z.array(journalLineSchema).min(2, 'A journal entry needs at least two lines — that is the whole idea.').max(50),
})

export type JournalCreateInput = z.infer<typeof journalCreateSchema>

/** `POST /api/v1/journal-entries/:id/reverse` — the reason is optional here, unlike a backdate. */
export const journalReverseSchema = z.object({
  reason: z.string().trim().min(3, 'If you give a reason it has to be a sentence.').max(300).optional(),
})

export type JournalReverseInput = z.infer<typeof journalReverseSchema>
