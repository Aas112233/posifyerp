import 'server-only'

// Manual journal entries: the general ledger's write path.
//
// WHAT A POSTING IS HERE
//   A header (who, when it was keyed, which day it lands in, what it was for) and two or more lines
//   that add up the same way twice: total debits = total credits. Nothing else in this file creates a
//   balance, a status or a "posted" flag, because `journal_entries` has no column for any of them —
//   the existence of the row IS the posting. That is why there is no edit and no delete: the table's
//   only vocabulary for a mistake is `reversed_entry_id`, so `reverseEntry` below is the correction
//   path and it leaves both the mistake and the correction standing.
//
// WHY THE ARITHMETIC IS POSTGRES'S JOB
//   "Debits equal credits" is the one invariant this module exists to protect, and it is checked over
//   amounts that arrive as decimal strings. Adding them in JavaScript is the mistake `AGENTS.md` names
//   (money is never a float), and a hand-rolled decimal adder would be a second arithmetic to keep
//   correct. So the line set is bound into one `SELECT … FROM (VALUES …)` as `numeric`, and the
//   database answers the question in the same statement that produces the totals for the refusal. This
//   happens BEFORE the entry number is allocated, so a refused entry does not burn a document number
//   that printed paper may already be expecting.
//
// THREE CALENDARS CAN REFUSE THE SAME DATE, AND ALL THREE ARE THE OWNER'S
//   * `accounting_periods` — the branch write gate every other money path uses, asked about the
//     poster's own branch because a journal entry has no branch of its own (see `periods.ts`).
//   * `fiscal_periods` — what `journal_entries.period_id` points at. A closed fiscal year is a signed-off
//     year, so an entry landing in one is refused even if the accounting-period gate happens to be open.
//   * today — an entry dated earlier than today is a backdate and needs `accounting.backdate` plus a
//     reason, exactly as an adjustment or a purchase payment does. The reason goes to `activity_log`,
//     because `journal_entries` has no backdate columns and this module does not invent columns to hold
//     a sentence it is only allowed to say once.
//
// WHY `posted_on` AND NOT `posted_at` CARRIES THE DATE
//   The table has both, and the schema's own comment on `posted_on` says it: `posted_at` is the machine
//   time the entry was keyed, `posted_on` is the period it lands in. Every ordering, filter and period
//   decision in this file uses `posted_on`. A report that sorted by `posted_at` would move an entry
//   between days depending on when somebody got round to typing it.

import type { PoolClient } from 'pg'
import { z } from 'zod'
import { query, withTransaction } from '../db/pool'
import { auditIn } from '../audit'
import { ApiError } from '../http/errors'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import { PERMISSION, listAllows } from '@/lib/permission-match'
import { rolesHolding } from '../security/rbac'
import type { Principal } from '../security/session'
import { localDay, nextReference } from './stock'
import { assertPeriodOpen, fiscalPeriodContaining } from './periods'
import type { AccountType } from '../contracts/accounts'
import type { JournalCreateInput, JournalLineInput, JournalReverseInput, JournalSearchQuery } from '../contracts/journal'

export type JournalLineDto = {
  id: string
  accountId: string
  accountCode: string
  accountName: string
  accountType: AccountType
  /** `numeric(14,2)` as text; '0.00' on the side this line is not. */
  debit: string
  credit: string
  /** debit − credit, signed. Derived in SQL so the client never subtracts money. */
  net: string
}

export type JournalSummary = {
  id: string
  entryNo: string
  description: string
  /** The day the entry lands in, `YYYY-MM-DD`. */
  postedOn: string
  /** The machine time it was keyed. Not the same fact as `postedOn`, and not interchangeable. */
  postedAt: string
  postedByName: string | null
  lineCount: number
  debitTotal: string
  creditTotal: string
  /** True when another entry has already reversed this one. */
  reversed: boolean
  reversedByEntryNo: string | null
  /** Set when THIS entry is the reversing one: the entry it undoes. */
  reversesEntryNo: string | null
  periodName: string | null
}

export type JournalDetail = JournalSummary & { lines: JournalLineDto[] }

type EntryDbRow = {
  id: string
  entry_no: string
  description: string
  posted_on: string
  posted_at: Date
  posted_by_name: string | null
  line_count: string | null
  debit_total: string | null
  credit_total: string | null
  reversed_by_entry_no: string | null
  reverses_entry_no: string | null
  period_name: string | null
}

const asSummary = (row: EntryDbRow): JournalSummary => ({
  id: row.id,
  entryNo: row.entry_no,
  description: row.description,
  postedOn: row.posted_on,
  postedAt: row.posted_at.toISOString(),
  postedByName: row.posted_by_name,
  lineCount: Number(row.line_count ?? 0),
  // An entry with no lines cannot exist (the contract refuses it), but the totals arrive through a
  // LEFT JOIN LATERAL, so null is handled rather than assumed impossible.
  debitTotal: row.debit_total ?? '0.00',
  creditTotal: row.credit_total ?? '0.00',
  reversed: row.reversed_by_entry_no !== null,
  reversedByEntryNo: row.reversed_by_entry_no,
  reversesEntryNo: row.reverses_entry_no,
  periodName: row.period_name,
})

/**
 * One entry, with its own line totals.
 *
 * The two LATERAL aggregates are scoped to a single entry — at most 50 lines each, because that is the
 * contract's cap — so a page of 25 entries sums at most 1,250 indexed rows. It is a per-document
 * figure, not a full-history aggregate, and `journal_lines_entry_id_idx` (0017) is what keeps it that way.
 */
const ENTRY_SELECT = `
  SELECT e.id, e.entry_no, e.description,
         to_char(e.posted_on, 'YYYY-MM-DD') AS posted_on, e.posted_at,
         poster.name AS posted_by_name,
         li.line_count, li.debit_total, li.credit_total,
         rev.entry_no AS reversed_by_entry_no,
         orig.entry_no AS reverses_entry_no,
         fp.name AS period_name
    FROM journal_entries e
    LEFT JOIN staff poster ON poster.id = e.posted_by
    LEFT JOIN journal_entries orig ON orig.id = e.reversed_entry_id
    LEFT JOIN fiscal_periods fp ON fp.id = e.period_id
    LEFT JOIN LATERAL (
      SELECT count(*) AS line_count, sum(l.debit)::text AS debit_total, sum(l.credit)::text AS credit_total
        FROM journal_lines l WHERE l.entry_id = e.id
    ) li ON true
    LEFT JOIN LATERAL (
      SELECT r.entry_no FROM journal_entries r
       WHERE r.reversed_entry_id = e.id
       ORDER BY r.posted_on DESC, r.entry_no DESC
       LIMIT 1
    ) rev ON true`

const entryCursorSchema = z.object({
  postedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  id: z.uuid(),
})

export async function listJournalEntries(
  principal: Principal,
  params: JournalSearchQuery,
): Promise<CursorPage<JournalSummary>> {
  void principal // An entry has no branch: see the header. The principal is still what got us here.
  const cursor = params.cursor ? entryCursorSchema.parse(decodeCursor(params.cursor, entryCursorSchema)) : null

  const where: string[] = []
  const args: unknown[] = []
  const bind = (value: unknown) => {
    args.push(value)
    return `$${args.length}`
  }

  if (params.q) {
    const needle = `%${params.q}%`
    where.push(`(e.entry_no ILIKE ${bind(needle)} OR e.description ILIKE ${bind(needle)})`)
  }
  if (params.accountId) {
    where.push(`EXISTS (SELECT 1 FROM journal_lines l WHERE l.entry_id = e.id AND l.account_id = ${bind(params.accountId)})`)
  }
  if (params.from) where.push(`e.posted_on >= ${bind(params.from)}`)
  if (params.to) where.push(`e.posted_on <= ${bind(params.to)}`)
  if (params.state === 'reversed') where.push(`EXISTS (SELECT 1 FROM journal_entries r WHERE r.reversed_entry_id = e.id)`)
  if (params.state === 'reversal') where.push(`e.reversed_entry_id IS NOT NULL`)
  if (params.state === 'open') where.push(`e.reversed_entry_id IS NULL AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.reversed_entry_id = e.id)`)
  if (cursor) {
    where.push(`(e.posted_on, e.id) < (${bind(cursor.postedOn)}::date, ${bind(cursor.id)}::uuid)`)
  }

  const rows = await query<EntryDbRow>(
    `${ENTRY_SELECT}
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY e.posted_on DESC, e.id DESC
      LIMIT ${bind(params.limit + 1)}`,
    args,
  )
  return toCursorPage(rows.rows.map(asSummary), params.limit, (row) => encodeCursor({ postedOn: row.postedOn, id: row.id }))
}

export async function getJournalEntry(principal: Principal, id: string): Promise<JournalDetail> {
  void principal
  const header = await query<EntryDbRow>(`${ENTRY_SELECT} WHERE e.id = $1`, [id])
  const row = header.rows[0]
  if (!row) throw new ApiError('NOT_FOUND', 'There is no journal entry with that id.')

  const lines = await query<{
    id: string
    account_id: string
    account_code: string
    account_name: string
    account_type: string
    debit: string
    credit: string
    net: string
  }>(
    `SELECT l.id, l.account_id, a.code AS account_code, a.name AS account_name, a.type AS account_type,
            l.debit::text, l.credit::text, (l.debit - l.credit)::text AS net
       FROM journal_lines l
       JOIN accounts a ON a.id = l.account_id
      WHERE l.entry_id = $1
      ORDER BY l.debit DESC, l.credit DESC, a.code`,
    [id],
  )

  return {
    ...asSummary(row),
    lines: lines.rows.map((line) => ({
      id: line.id,
      accountId: line.account_id,
      accountCode: line.account_code,
      accountName: line.account_name,
      accountType: line.account_type as AccountType,
      debit: line.debit,
      credit: line.credit,
      net: line.net,
    })),
  }
}

// ---------------------------------------------------------------------------
// Posting
// ---------------------------------------------------------------------------

/**
 * Post an entry.
 *
 * Order is the whole design: date → permissions → periods → accounts → arithmetic → document number →
 * rows. Everything that can be refused is refused before the first write, so a refusal leaves no
 * header, no half a set of lines and no burned entry number.
 */
export async function createJournalEntry(principal: Principal, input: JournalCreateInput): Promise<JournalDetail> {
  const today = localDay()
  const postedOn = input.postedOn ?? today
  if (postedOn > today) {
    throw new ApiError('VALIDATION_ERROR', 'A journal entry cannot be dated in the future. Post it on the day it belongs to.')
  }

  const backdated = postedOn !== today
  if (backdated) {
    if (!listAllows(principal.permissions, PERMISSION.accountingBackdate)) {
      throw ApiError.forbidden(PERMISSION.accountingBackdate, await rolesHolding(PERMISSION.accountingBackdate))
    }
    if (!input.backdateReason || input.backdateReason.trim().length < 3) {
      throw new ApiError(
        'VALIDATION_ERROR',
        'Say why this entry is dated earlier than today. A posting in someone else\u2019s closed week needs a reason an auditor can read.',
        { details: { field: 'backdateReason' } },
      )
    }
  }

  const id = await withTransaction(async (client) => {
    await assertPeriodOpen(client, principal.branchId, postedOn)

    const fiscal = await fiscalPeriodContaining(client, postedOn)
    if (fiscal?.closedAt) {
      throw new ApiError('CONFLICT', `${fiscal.name} was closed on ${fiscal.closedAt.slice(0, 10)}. An entry cannot land in a fiscal year that has been signed off.`)
    }

    const accountIds = [...new Set(input.lines.map((line) => line.accountId))]
    const known = await client.query<{ id: string }>('SELECT id FROM accounts WHERE id = ANY($1::uuid[])', [accountIds])
    if (known.rowCount !== accountIds.length) {
      const found = new Set(known.rows.map((row) => row.id))
      const missing = accountIds.filter((accountId) => !found.has(accountId))
      throw new ApiError(
        'VALIDATION_ERROR',
        `${missing.length} of the accounts on this entry ${missing.length === 1 ? 'is' : 'are'} not in the chart. Add the account first — a posting against an id that names nothing is a balance nobody can explain.`,
      )
    }

    await assertBalanced(client, input.lines)

    const entryNo = await nextReference(client, 'JE', postedOn)
    const header = await client.query<{ id: string }>(
      `INSERT INTO journal_entries (entry_no, period_id, description, posted_by, posted_on, reversed_entry_id)
       VALUES ($1, $2, $3, $4, $5::date, NULL)
       RETURNING id`,
      [entryNo, fiscal?.id ?? null, input.description, principal.staffId, postedOn],
    )
    const entryId = header.rows[0].id

    // One statement for the whole line set: a partial entry is not a thing an operator should ever be
    // able to leave behind, and a 50-line loop of round trips makes that easier to do by accident.
    await client.query(
      `INSERT INTO journal_lines (entry_id, account_id, debit, credit)
       SELECT $1, t.account_id, t.debit, t.credit
         FROM unnest($2::uuid[], $3::numeric[], $4::numeric[]) AS t(account_id, debit, credit)`,
      [
        entryId,
        input.lines.map((line) => line.accountId),
        input.lines.map((line) => line.debit ?? '0'),
        input.lines.map((line) => line.credit ?? '0'),
      ],
    )

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'journal.posted',
      target: `journal_entry:${entryId}`,
      metadata: {
        entryNo,
        postedOn,
        backdated,
        backdateReason: backdated ? input.backdateReason!.trim() : null,
        lines: input.lines.length,
        accounts: accountIds.length,
        description: input.description,
      },
    })
    return entryId
  })

  // Re-read outside the transaction: the response should be what the book now holds, not a snapshot
  // taken before the commit (the mistake `approveCount` still carries).
  return getJournalEntry(principal, id)
}

/**
 * Debits equal credits, asked of the database.
 *
 * `totals` are returned by the same statement so a refusal can print the two figures and the
 * difference rather than only saying "unbalanced".
 */
async function assertBalanced(client: PoolClient, lines: JournalLineInput[]): Promise<void> {
  const values: string[] = []
  const args: unknown[] = []
  for (const line of lines) {
    args.push(line.debit ?? '0', line.credit ?? '0')
    values.push(`($${args.length - 1}::numeric, $${args.length}::numeric)`)
  }
  const check = await client.query<{ debits: string; credits: string; balanced: boolean }>(
    `SELECT coalesce(sum(v.debit), 0)::text AS debits,
            coalesce(sum(v.credit), 0)::text AS credits,
            coalesce(sum(v.debit), 0) = coalesce(sum(v.credit), 0) AS balanced
       FROM (VALUES ${values.join(', ')}) AS v (debit, credit)`,
    args,
  )
  const row = check.rows[0]
  if (!row.balanced) {
    const difference = await client.query<{ gap: string }>(
      `SELECT (coalesce(sum(v.debit), 0) - coalesce(sum(v.credit), 0))::text AS gap
         FROM (VALUES ${values.join(', ')}) AS v (debit, credit)`,
      args,
    )
    throw new ApiError(
      'VALIDATION_ERROR',
      `The entry does not balance: debits ${row.debits}, credits ${row.credits}, out by ${difference.rows[0].gap}. Every line of a journal entry has to be paid for by another line.`,
    )
  }
}

/**
 * Undo an entry by posting its mirror.
 *
 * The original keeps its number and its lines; the new entry carries `reversed_entry_id` pointing at
 * it, which is the only correction the schema can express. Reversing is dated today (so the today
 * period gate applies, not the original date's: you are allowed to correct a closed week, you are not
 * allowed to post into it), and an entry that has already been reversed cannot be reversed twice —
 * that would leave the book with two competing corrections and no way to tell which one the shop means.
 */
export async function reverseJournalEntry(principal: Principal, id: string, input: JournalReverseInput): Promise<JournalDetail> {
  const today = localDay()

  const reversalId = await withTransaction(async (client) => {
    const original = await client.query<{
      id: string
      entry_no: string
      description: string
      posted_on: string
      reversed_entry_id: string | null
    }>(
      `SELECT id, entry_no, description, to_char(posted_on, 'YYYY-MM-DD') AS posted_on, reversed_entry_id
         FROM journal_entries WHERE id = $1 FOR UPDATE`,
      [id],
    )
    const entry = original.rows[0]
    if (!entry) throw new ApiError('NOT_FOUND', 'There is no journal entry with that id.')

    const already = await client.query<{ entry_no: string }>(
      `SELECT entry_no FROM journal_entries WHERE reversed_entry_id = $1 ORDER BY posted_on DESC LIMIT 1`,
      [id],
    )
    if (already.rows[0]) {
      throw new ApiError('CONFLICT', `${entry.entry_no} has already been reversed by ${already.rows[0].entry_no}. Two reversals of one entry leave the book with two answers.`)
    }

    await assertPeriodOpen(client, principal.branchId, today)
    const fiscal = await fiscalPeriodContaining(client, today)
    if (fiscal?.closedAt) {
      throw new ApiError('CONFLICT', `${fiscal.name} is closed, so the reversing entry cannot be dated today.`)
    }

    const lines = await client.query<{ account_id: string; debit: string; credit: string }>(
      `SELECT account_id, debit::text, credit::text FROM journal_lines WHERE entry_id = $1 ORDER BY account_id`,
      [id],
    )
    if (!lines.rowCount) throw new ApiError('CONFLICT', `${entry.entry_no} has no lines, so there is nothing to reverse.`)

    const entryNo = await nextReference(client, 'JE', today)
    const description = `Reversal of ${entry.entry_no}${input.reason ? `: ${input.reason.trim()}` : `: ${entry.description}`}`.slice(0, 300)
    const header = await client.query<{ id: string }>(
      `INSERT INTO journal_entries (entry_no, period_id, description, posted_by, posted_on, reversed_entry_id)
       VALUES ($1, $2, $3, $4, $5::date, $6)
       RETURNING id`,
      [entryNo, fiscal?.id ?? null, description, principal.staffId, today, id],
    )
    const reversal = header.rows[0].id

    await client.query(
      `INSERT INTO journal_lines (entry_id, account_id, debit, credit)
       SELECT $1, t.account_id, t.credit, t.debit
         FROM unnest($2::uuid[], $3::numeric[], $4::numeric[]) AS t(account_id, debit, credit)`,
      [
        reversal,
        lines.rows.map((line) => line.account_id),
        lines.rows.map((line) => line.debit),
        lines.rows.map((line) => line.credit),
      ],
    )

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'journal.reversed',
      target: `journal_entry:${id}`,
      metadata: { entryNo, reverses: entry.entry_no, reason: input.reason?.trim() ?? null },
    })
    return reversal
  })

  return getJournalEntry(principal, reversalId)
}
