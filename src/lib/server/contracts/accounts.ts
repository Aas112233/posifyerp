import { z } from 'zod'

/**
 * The chart of accounts, and the vocabulary of the general ledger.
 *
 * WHAT THE TABLE ACTUALLY IS
 *   `accounts (id, code text UNIQUE NOT NULL, name text NOT NULL, type text NOT NULL CHECK (type IN
 *   ('asset','liability','equity','income','expense')), parent_id → accounts)`. That is the whole
 *   row: there is no status, no branch, no opening balance, no `is_bank`, no archived flag. So none
 *   of those appear in a contract here, because a field a screen can set and the database cannot
 *   store is a field that silently does nothing (`AGENTS.md`, one source of truth per fact).
 *
 *   The consequence worth stating out loud: an account's balance is not a column. It is the sum of
 *   its journal lines, and the only honest place to read it is a read that says so — the ledger and
 *   the trial balance. Nothing in this file offers a balance, and nothing that imports it should
 *   start.
 *
 * WHY THE CODE IS A STRING BUT RESTRICTED
 *   `code` is what the statement prints and what a shop quotes when it says "put it against 5200".
 *   It is the natural key and it is UNIQUE, so it is chosen once and rarely changed — which is why
 *   changing it is refused once the account carries postings rather than being a free patch. The
 *   pattern allows the four-digit numeric codes this chart starts with and the lettered ones a shop
 *   invents later, and refuses the spaces and punctuation that make a code impossible to type from
 *   paper.
 *
 * WHY TYPE IS AN ENUM AND NOT FREE TEXT
 *   `type` decides which statement an account appears on and on which side its balance is normal.
 *   The column already CHECKs five values, so this is the same five, spelled once. A sixth value
 *   would be refused by the database, and a contract that accepted a sixth would be a form that
 *   fails at save time for a reason the operator cannot see.
 */

/** The five `accounts.type` values, in the order a statement presents them. */
export const ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'income', 'expense'] as const

export type AccountType = (typeof ACCOUNT_TYPES)[number]

/**
 * A debit balance is natural for assets and expenses, a credit balance for the rest.
 *
 * This is presentation arithmetic, not a stored fact — the sign of a balance comes from the ledger
 * read — but it lives next to the type list so the screens, the ledger and the trial balance cannot
 * each carry their own idea of which side an account normally sits on.
 */
export const NORMAL_SIDE: Record<AccountType, 'debit' | 'credit'> = {
  asset: 'debit',
  expense: 'debit',
  liability: 'credit',
  equity: 'credit',
  income: 'credit',
}

/**
 * 1–20 characters, starting with a digit or a letter. Dot and dash are allowed because sub-account
 * codes are written both ways (5200.10, 5200-Water) and forbidding them would only push shops into
 * codes like `52001Water`.
 */
const accountCode = z
  .string()
  .trim()
  .regex(/^[0-9A-Za-z][0-9A-Za-z.\-]{0,19}$/u, 'A code is 1–20 characters: letters, digits, dot or dash, starting with a letter or digit.')

export const accountCreateSchema = z.object({
  code: accountCode,
  name: z.string().trim().min(2, 'An account needs a name worth printing on a statement.').max(120),
  type: z.enum(ACCOUNT_TYPES),
  /** Null or absent means top level. The service refuses a parent of another type or a cycle. */
  parentId: z.string().uuid().nullish(),
})

export type AccountCreateInput = z.infer<typeof accountCreateSchema>

/**
 * `PATCH /api/v1/accounts/:id`.
 *
 * Every field is patchable in principle — `code` and `type` are refused by the service once the
 * account carries postings, because re-typing a posted account reclassifies history that has already
 * been reported on. A chart is edited freely before it is used and carefully afterwards.
 */
export const accountPatchSchema = accountCreateSchema.partial()

export type AccountPatchInput = z.infer<typeof accountPatchSchema>

/** `GET /api/v1/accounts` — a whole master, like units and categories, so no page query. */
export const accountSearchSchema = z.object({
  q: z.string().trim().max(60).optional(),
  /** The picker filter every money document needs: `type=asset` is the list of drawers and banks. */
  type: z.enum(ACCOUNT_TYPES).optional(),
})

export type AccountSearchQuery = z.infer<typeof accountSearchSchema>
