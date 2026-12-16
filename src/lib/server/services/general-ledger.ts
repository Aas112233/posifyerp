import 'server-only'

// The general ledger read path: one account's movements, and the trial balance.
//
// WHAT A BALANCE IS IN THIS DATABASE
//   There is no balance column on `accounts`, and that is the correct design: a balance is the running
//   total of the journal lines posted to an account, so storing one beside them would be a second
//   answer to the same question — the thing `AGENTS.md` refuses, and the thing that goes stale the
//   moment a back-dated entry lands. Every figure in this file is therefore derived from
//   `journal_lines` at read time, by an aggregate that names the rows it summed.
//
// THE LEDGER: AN OPENING BALANCE AND A WINDOW
//   A printed ledger says "brought forward", then lists the movements, then carries them on. That is
//   three facts and they cost different amounts:
//
//     * opening balance — `SUM(debit − credit)` over every line on the account before the window. This
//       one is cumulative by definition; there is no way to state "what the account was worth on 1 April"
//       without looking at everything before 1 April. `journal_lines_account_entry_idx` (0017) makes it
//       an index walk per account rather than a scan of the table, and it is one statement per request.
//     * the window's own debits, credits and count — bounded by the contract's 366-day ceiling, so it
//       cannot become a full-history aggregate by someone leaving the filter out.
//     * the page of lines, in the order the book is read (oldest first), with the running balance
//       computed by a window function over the WINDOW rather than over the page. That distinction is the
//       whole trick: computing it over the page would restart the balance at each page's first row and
//       print a figure that changes depending on how far you have scrolled. The keyset predicate is
//       therefore applied OUTSIDE the windowed subquery.
//
// THE TRIAL BALANCE: ONE AGGREGATE, NOT A LOOP
//   Every account with a non-zero net effect up to `asOf`, with the grand totals riding along in the same
//   statement as a window over the aggregate (`sum(sum(debit)) OVER ()`) so the answer cannot come from a
//   different row set than the figures beside it. It is a whole-of-history aggregate and it does not
//   pretend otherwise — that is what a trial balance is, and it is why this is a screen an operator opens
//   deliberately rather than a column on a list.
//
// WHY `posted_on` AND NOT `posted_at` DECIDES WHAT IS INSIDE A BALANCE
//   An entry dated into a period is part of that period's figures whatever day it was keyed, which is
//   exactly what `journal_entries.posted_on` is for. Filtering a balance by `posted_at` would mean the
//   trial balance for 30 April silently changed after 30 April because someone caught up on paperwork.

import { query } from '../db/pool'
import { ApiError } from '../http/errors'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import { localDay } from '../../dates'
import { z } from 'zod'
import { NORMAL_SIDE, type AccountType } from '../contracts/accounts'
import type { LedgerSearchQuery, TrialBalanceSearchQuery } from '../contracts/ledger'

export type LedgerLine = {
  /** The journal line's own id — the page cursor is (postedOn, lineId). */
  id: string
  entryId: string
  entryNo: string
  description: string
  postedOn: string
  debit: string
  credit: string
  /** Opening balance plus every line up to and including this one, in window order. */
  runningBalance: string
}

export type AccountLedger = {
  account: { id: string; code: string; name: string; type: AccountType; normalSide: 'debit' | 'credit' }
  from: string
  to: string
  /** `SUM(debit − credit)` before `from`. Null only when the account had no lines at all. */
  openingBalance: string
  windowDebits: string
  windowCredits: string
  windowCount: number
  closingBalance: string
  page: CursorPage<LedgerLine>
}

export type TrialBalanceRow = {
  accountId: string
  code: string
  name: string
  type: AccountType
  debits: string
  credits: string
  /** debits − credits, signed. Presentation picks the side from the account type. */
  balance: string
  /** The net on the side it actually is: a debit balance in `debitSide`, a credit one in `creditSide`. */
  debitSide: string
  creditSide: string
  /** Which side this kind of account normally sits on. */
  normalSide: 'debit' | 'credit'
  /** True when the balance is on the other side — an overdrawn drawer, a supplier with a debit. */
  abnormal: boolean
}

export type TrialBalance = {
  asOf: string
  rows: TrialBalanceRow[]
  totals: { debits: string; credits: string; accounts: number; balanced: boolean }
  /** True when the statement holds more accounts than this read returns. The screen says so out loud. */
  truncated: boolean
}

const ledgerCursorSchema = z.object({
  postedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  entryNo: z.string().min(1),
  id: z.uuid(),
})

/**
 * One account's ledger for one window.
 *
 * The account row is read first so an unknown id is a 404 with the account's name in the message rather
 * than an empty ledger that looks like a quiet month.
 */
export async function getAccountLedger(accountId: string, params: LedgerSearchQuery): Promise<AccountLedger> {
  const account = await query<{ id: string; code: string; name: string; type: string }>(
    'SELECT id, code, name, type FROM accounts WHERE id = $1',
    [accountId],
  )
  const row = account.rows[0]
  if (!row) throw new ApiError('NOT_FOUND', 'There is no account with that id, so there is no ledger to read.')
  const normalSide = NORMAL_SIDE[row.type as AccountType]

  const cursor = params.cursor ? ledgerCursorSchema.parse(decodeCursor(params.cursor, ledgerCursorSchema)) : null

  // 1. Brought forward. One indexed aggregate over the account's pre-window lines.
  const opening = await query<{ balance: string }>(
    `SELECT coalesce(sum(l.debit - l.credit), 0)::text AS balance
       FROM journal_lines l
       JOIN journal_entries e ON e.id = l.entry_id
      WHERE l.account_id = $1 AND e.posted_on < $2::date`,
    [accountId, params.from],
  )

  // 2. The window's own totals, from the same predicate the page uses.
  const totals = await query<{ debits: string; credits: string; n: string; closing: string }>(
    `SELECT coalesce(sum(l.debit), 0)::text AS debits,
            coalesce(sum(l.credit), 0)::text AS credits,
            count(*)::text AS n,
            ($3::numeric + coalesce(sum(l.debit - l.credit), 0))::text AS closing
       FROM journal_lines l
       JOIN journal_entries e ON e.id = l.entry_id
      WHERE l.account_id = $1 AND e.posted_on >= $2::date AND e.posted_on <= $4::date`,
    [accountId, params.from, opening.rows[0].balance, params.to],
  )

  // 3. The page. The window function runs over the whole window; the keyset predicate is applied to the
  //    result, so a page-two balance continues the first page's rather than starting again.
  const args: unknown[] = [accountId, params.from, params.to, opening.rows[0].balance]
  const bind = (value: unknown) => {
    args.push(value)
    return `$${args.length}`
  }
  const after = cursor
    ? `WHERE (t.posted_on, t.entry_no, t.line_id) > (${bind(cursor.postedOn)}::date, ${bind(cursor.entryNo)}, ${bind(cursor.id)}::uuid)`
    : ''
  const limit = bind(params.limit + 1)

  const lines = await query<{
    line_id: string
    entry_id: string
    entry_no: string
    description: string
    posted_on: string
    debit: string
    credit: string
    running: string
  }>(
    `SELECT * FROM (
       SELECT l.id AS line_id, e.id AS entry_id, e.entry_no, e.description,
              to_char(e.posted_on, 'YYYY-MM-DD') AS posted_on,
              l.debit::text, l.credit::text,
              -- A ledger's order within one day has to be stated, not left to the line's random uuid: the
              -- running balance depends on it. entry_no is the document order the shop reads.
              ($4::numeric + sum(l.debit - l.credit) OVER (ORDER BY e.posted_on, e.entry_no, l.id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW))::text AS running
         FROM journal_lines l
         JOIN journal_entries e ON e.id = l.entry_id
        WHERE l.account_id = $1
          AND e.posted_on >= $2::date AND e.posted_on <= $3::date
     ) t
     ${after}
      ORDER BY t.posted_on, t.entry_no, t.line_id
      LIMIT ${limit}`,
    args,
  )

  const page = toCursorPage(
    lines.rows.map((line) => ({
      id: line.line_id,
      entryId: line.entry_id,
      entryNo: line.entry_no,
      description: line.description,
      postedOn: line.posted_on,
      debit: line.debit,
      credit: line.credit,
      runningBalance: line.running,
    })),
    params.limit,
    (line) => encodeCursor({ postedOn: line.postedOn, entryNo: line.entryNo, id: line.id }),
  )

  return {
    account: { id: row.id, code: row.code, name: row.name, type: row.type as AccountType, normalSide },
    from: params.from,
    to: params.to,
    openingBalance: opening.rows[0].balance,
    windowDebits: totals.rows[0].debits,
    windowCredits: totals.rows[0].credits,
    windowCount: Number(totals.rows[0].n),
    closingBalance: totals.rows[0].closing,
    page,
  }
}

/**
 * The trial balance as of one day.
 *
 * Only accounts whose debits and credits do not cancel appear: an account that nets to zero has no
 * balance to try, and listing it would push the accounts that do carry a figure off the screen. The
 * grand totals come from the same statement (a window over the aggregate), so `balanced` is a fact about
 * the rows being shown rather than a second read that could disagree with them.
 */
export async function getTrialBalance(params: TrialBalanceSearchQuery): Promise<TrialBalance> {
  const today = localDay()
  const asOf = params.asOf ?? today
  if (asOf > today) {
    throw new ApiError('VALIDATION_ERROR', 'You cannot take a trial balance as of a day that has not happened yet.')
  }

  const where: string[] = [`e.posted_on <= $1::date`]
  const args: unknown[] = [asOf]
  const bind = (value: unknown) => {
    args.push(value)
    return `$${args.length}`
  }
  if (params.type) where.push(`a.type = ${bind(params.type)}`)
  if (params.q) {
    const needle = `%${params.q}%`
    where.push(`(a.code ILIKE ${bind(needle)} OR a.name ILIKE ${bind(needle)})`)
  }

  const rows = await query<{
    account_id: string
    code: string
    name: string
    type: string
    debits: string
    credits: string
    balance: string
    total_debits: string
    total_credits: string
    accounts: string
    balanced: boolean
  }>(
    `SELECT a.id AS account_id, a.code, a.name, a.type,
            sum(l.debit)::text AS debits,
            sum(l.credit)::text AS credits,
            (sum(l.debit) - sum(l.credit))::text AS balance,
            sum(sum(l.debit)) OVER ()::text AS total_debits,
            sum(sum(l.credit)) OVER ()::text AS total_credits,
            count(*) OVER ()::text AS accounts,
            sum(sum(l.debit)) OVER () = sum(sum(l.credit)) OVER () AS balanced
       FROM accounts a
       JOIN journal_lines l ON l.account_id = a.id
       JOIN journal_entries e ON e.id = l.entry_id
      WHERE ${where.join(' AND ')}
      GROUP BY a.id, a.code, a.name, a.type
     HAVING sum(l.debit) <> sum(l.credit)
     ORDER BY length(a.code), a.code, a.name
      LIMIT 400`,
    args,
  )

  const first = rows.rows[0]
  const mapped = rows.rows.map((line) => {
    const side = NORMAL_SIDE[line.type as AccountType]
    const negative = line.balance.startsWith('-')
    const absolute = negative ? line.balance.slice(1) : line.balance
    // Which column a balance belongs in is a fact about the money, not about the account's type: where
    // debits exceed credits it IS a debit balance, whoever holds it. The first attempt asked the account
    // type instead, which put Sales Revenue's 500.00 credit balance in a debit column — a statement that
    // adds up and reads wrong at the same time.
    const isDebitBalance = !negative
    return {
      accountId: line.account_id,
      code: line.code,
      name: line.name,
      type: line.type as AccountType,
      debits: line.debits,
      credits: line.credits,
      balance: line.balance,
      debitSide: isDebitBalance ? absolute : '',
      creditSide: isDebitBalance ? '' : absolute,
      normalSide: side,
      // A bank account in credit or a supplier in debit: worth marking, never worth hiding behind a sign.
      abnormal: (side === 'debit') !== isDebitBalance,
    }
  })

  return {
    asOf,
    rows: mapped,
    totals: {
      debits: first?.total_debits ?? '0.00',
      credits: first?.total_credits ?? '0.00',
      accounts: Number(first?.accounts ?? '0'),
      // An empty trial balance is balanced by definition: nothing to try, nothing out.
      balanced: first ? first.balanced : true,
    },
    // `count(*) OVER ()` is computed before LIMIT, so the two figures disagreeing is the screen's
    // notice that the shop has more accounts with balances than one statement page carries.
    truncated: rows.rows.length < Number(first?.accounts ?? '0'),
  }
}
