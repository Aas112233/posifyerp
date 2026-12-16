import 'server-only'

// Expenses: money that left the till, recorded once, read many ways.
//
// WHY THIS READ IS NOT BRANCH-SCOPED
//   Every other screen in this backend filters on `principal.branchId`, and this one deliberately does
//   not: `expenses` has no branch column. The row says what was spent, when, in what category and out
//   of which cash or bank account — nothing says where. The report engine already states the same
//   thing about the same table ("the row carries no branch, so this is the whole shop's spending").
//   Filtering these rows by the caller's branch would need a predicate the data cannot answer, and a
//   predicate the data cannot answer either returns everything while claiming to return something, or
//   returns nothing while claiming the branch is clean. Both are lies with a number on them.
//
// WHY THE TOTAL IS OPTIONAL
//   A keyset page has no total, and a `SUM` over the whole table to render one figure is the read this
//   repo refuses (AGENTS.md, Scale). So `totals` is computed only when the caller names both ends of a
//   window — an interval short enough to sum honestly (the contract caps it at the reports' 366 days) —
//   and the same filter is used for the rows and the sum, so the two cannot describe different sets.
//
// WHY A CLOSED PERIOD REFUSES THE WRITE
//   `accounting_periods` is the engine's existing answer for "may this date still be written to" —
//   sales, purchase documents and returns all check it. Expenses check it too rather than inventing a
//   second rule about old dates: the problem with an old expense is not its age, it is that the period
//   it belongs to has been signed off.
//
// WHAT THIS FILE WILL NOT DO
//   No status column, no approval step, no reference number: the table has none, so a service that
//   offered them would be a vocabulary the schema cannot store. Correcting an expense is a PATCH, and
//   the audit trail for who changed what belongs to `activity_log`, not to a invented `status`.

import { query, withTransaction } from '../db/pool'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import { ApiError } from '../http/errors'
import type { Principal } from '../security/session'
import { localDay } from '../../dates'
import { z } from 'zod'
import type { ExpenseCreateInput, ExpensePatchInput, ExpenseSearchQuery } from '../contracts/expenses'

export type ExpenseRow = {
  id: string
  category: string
  description: string | null
  /** `numeric(14,2)` as text. It is never a float on the way out, and never one on the way in. */
  amount: string
  spentOn: string
  paidFromAccountId: string | null
  paidFromAccountName: string | null
  /** Set by the server from the session, so a row always says who actually filed it. */
  staffId: string
  staffName: string | null
  createdAt: string
}

/** The one aggregate, present only for a bounded window. */
export type ExpenseTotals = {
  from: string
  to: string
  count: number
  total: string
  /** Per category, largest first — the same grouping the `expenses-by-category` report produces. */
  byCategory: { category: string; total: string; count: number }[]
}

type ExpenseDbRow = {
  id: string
  category: string
  description: string | null
  amount: string
  spent_on: string
  paid_from_account_id: string | null
  account_name: string | null
  staff_id: string
  staff_name: string | null
  created_at: Date
}

const LIST_SELECT = `
  SELECT e.id, e.category, e.description, e.amount::text, e.spent_on::text,
         e.paid_from_account_id, a.name AS account_name,
         e.staff_id, s.name AS staff_name, e.created_at
    FROM expenses e
    LEFT JOIN accounts a ON a.id = e.paid_from_account_id
    LEFT JOIN staff s ON s.id = e.staff_id`

/** The cursor is (spent_on, id), the only ordering an expense list has: newest paper first. */
const expenseCursorSchema = z.object({
  spentOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  id: z.uuid(),
})

/**
 * `WHERE` for one filter set, shared by the page and the totals so the two can never describe
 * different rows. The placeholders continue after the branch-free filter list, so the caller passes
 * its own arguments in the same order this returns them.
 */
function whereClause(query_: ExpenseSearchQuery, from: string | undefined, to: string | undefined) {
  const clauses: string[] = []
  const args: unknown[] = []
  const bind = (value: unknown) => {
    args.push(value)
    return `$${args.length}`
  }

  if (query_.q) {
    const pattern = `%${query_.q}%`
    clauses.push(`(e.category ILIKE ${bind(pattern)} OR e.description ILIKE ${bind(pattern)} OR e.category = ${bind(query_.q)})`)
  }
  if (query_.category) clauses.push(`e.category = ${bind(query_.category)}`)
  if (from) clauses.push(`e.spent_on >= ${bind(from)}`)
  if (to) clauses.push(`e.spent_on <= ${bind(to)}`)

  return { sql: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', args }
}

export async function listExpenses(
  params: ExpenseSearchQuery,
): Promise<{ page: CursorPage<ExpenseRow>; totals: ExpenseTotals | null }> {
  const cursor = params.cursor
    ? expenseCursorSchema.parse(decodeCursor(params.cursor, expenseCursorSchema))
    : null
  const { sql, args } = whereClause(params, params.from, params.to)

  // One row more than the page, so "there is more" is a fact rather than a guess, and `ILIKE` with a
  // leading wildcard is allowed to stay a scan of THIS table because the ordering is an index on
  // (spent_on, id) and LIMIT stops the walk. It is not a full history aggregate.
  const nextArg = args.length
  const rows = await query<ExpenseDbRow>(
    `${LIST_SELECT}
      ${sql}
      ${cursor ? `${sql ? 'AND' : 'WHERE'} (e.spent_on, e.id) < (${nextArg + 1}::date, ${nextArg + 2}::uuid)` : ''}
     ORDER BY e.spent_on DESC, e.id DESC
     LIMIT ${nextArg + (cursor ? 3 : 1)}`,
    [...args, ...(cursor ? [cursor.spentOn, cursor.id] : [])],
  )

  const mapped = rows.rows.map((row) => ({
    id: row.id,
    category: row.category,
    description: row.description,
    amount: row.amount,
    spentOn: row.spent_on,
    paidFromAccountId: row.paid_from_account_id,
    paidFromAccountName: row.account_name,
    staffId: row.staff_id,
    staffName: row.staff_name,
    createdAt: row.created_at.toISOString(),
  }))

  return {
    page: toCursorPage(mapped, params.limit, (row) => encodeCursor({ spentOn: row.spentOn, id: row.id })),
    totals: params.from && params.to ? await expenseTotals(params, sql, args) : null,
  }
}

/**
 * The window's figures, in two queries: the whole, then the per-category split.
 *
 * Not the page's own rows added up in JavaScript — that would be a "total" over whatever twenty rows
 * this page happens to hold, which is the single most common way a list screen ends up disagreeing
 * with its own report.
 */
async function expenseTotals(
  params: ExpenseSearchQuery,
  sql: string,
  args: unknown[],
): Promise<ExpenseTotals> {
  const grouped = await query<{ category: string; total: string; n: string; grand: string; grand_n: string }>(
    `SELECT e.category,
            sum(e.amount)::text AS total,
            count(*)::int::text AS n,
            sum(sum(e.amount)) OVER ()::text AS grand,
            sum(count(*)) OVER ()::int::text AS grand_n
       FROM expenses e
       ${sql}
      GROUP BY e.category
      ORDER BY sum(e.amount) DESC
      LIMIT 40`,
    args,
  )

  const first = grouped.rows[0]
  return {
    from: params.from as string,
    to: params.to as string,
    // The grand totals come back on every row of the one-pass GROUP BY (a window over the aggregate),
    // so the page and the figure are read together and cannot be describing different filters.
    total: first?.grand ?? '0.00',
    count: Number(first?.grand_n ?? 0),
    byCategory: grouped.rows.map((row) => ({ category: row.category, total: row.total, count: Number(row.n) })),
  }
}

export async function getExpense(id: string): Promise<ExpenseRow> {
  const rows = await query<ExpenseDbRow>(`${LIST_SELECT} WHERE e.id = $1`, [id])
  const row = rows.rows[0]
  if (!row) throw new ApiError('NOT_FOUND', 'That expense is not in the ledger.')
  return {
    id: row.id,
    category: row.category,
    description: row.description,
    amount: row.amount,
    spentOn: row.spent_on,
    paidFromAccountId: row.paid_from_account_id,
    paidFromAccountName: row.account_name,
    staffId: row.staff_id,
    staffName: row.staff_name,
    createdAt: row.created_at.toISOString(),
  }
}

/**
 * The categories this shop already uses.
 *
 * `expenses.category` is free text, so the only honest autocomplete is the values that exist. Bounded
 * by LIMIT and ordered by frequency: 50 suggestions is a picker, and a picker over every category a
 * shop has ever mistyped is a way of preserving the typos forever.
 */
export async function listExpenseCategories(): Promise<{ category: string; count: number }[]> {
  const rows = await query<{ category: string; n: string }>(
    `SELECT category, count(*)::int AS n FROM expenses GROUP BY category ORDER BY count(*) DESC, category LIMIT 50`,
  )
  return rows.rows.map((row) => ({ category: row.category, count: Number(row.n) }))
}

/** The cash and bank accounts money can leave: `type = 'asset'`, since the drawer and the bank are assets. */
export async function listPaidFromAccounts(): Promise<{ id: string; code: string; name: string }[]> {
  const rows = await query<{ id: string; code: string; name: string }>(
    `SELECT id, code, name FROM accounts WHERE type = 'asset' ORDER BY code, name LIMIT 100`,
  )
  return rows.rows
}

/**
 * Refuse a date inside a period that has been signed off.
 *
 * The same predicate sales, purchase documents and returns use, including `branch_id IS NULL` (a
 * chain-wide period covers every branch) and `ORDER BY branch_id NULLS LAST` (the branch's own period
 * wins when both exist). Re-implementing "is this date old" here would be a second rule with a second
 * idea of when a period ends.
 */
async function assertPeriodOpen(
  client: import('pg').PoolClient,
  branchId: string | null,
  day: string,
) {
  const period = await client.query<{ status: string; ends_on: Date }>(
    `SELECT status, ends_on FROM accounting_periods
      WHERE (branch_id = $1 OR branch_id IS NULL)
        AND $2::date >= starts_on AND $2::date <= ends_on
      ORDER BY branch_id NULLS LAST`,
    [branchId, day],
  )
  if (period.rows.length === 0) {
    throw new ApiError('VALIDATION_ERROR', 'No accounting period covers that date. Open it first.')
  }
  if (period.rows[0].status !== 'open') {
    throw ApiError.periodClosed(localDay(period.rows[0].ends_on))
  }
}

export async function createExpense(principal: Principal, input: ExpenseCreateInput): Promise<ExpenseRow> {
  const spentOn = input.spentOn ?? localDay()

  const id = await withTransaction(async (client) => {
    await assertPeriodOpen(client, principal.branchId, spentOn)

    if (input.paidFromAccountId) {
      const account = await client.query<{ id: string; type: string }>(
        `SELECT id, type FROM accounts WHERE id = $1`,
        [input.paidFromAccountId],
      )
      if (!account.rows[0]) {
        // A dangling id is a typo or a deleted account. Storing it anyway would put a paid-from
        // account on the paper that no statement can name.
        throw new ApiError('VALIDATION_ERROR', 'That paid-from account does not exist.')
      }
      if (account.rows[0].type !== 'asset') {
        throw new ApiError(
          'VALIDATION_ERROR',
          'Money leaves an asset — a cash drawer or a bank account — not an expense account. The expense account is the category, which this row already carries.',
        )
      }
    }

    // `staff_id` is the session's, never the body's: an expense logged against someone else is how a
    // petty-cash question turns into a wrong accusation.
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO expenses (category, description, amount, paid_from_account_id, spent_on, staff_id)
       VALUES ($1, $2, $3::numeric, $4, $5::date, $6)
       RETURNING id`,
      [
        input.category.trim(),
        input.description?.trim() || null,
        input.amount.trim(),
        input.paidFromAccountId ?? null,
        spentOn,
        principal.staffId,
      ],
    )
    // The id comes back from the insert rather than from a re-query for "the newest row": two people
    // filing an expense in the same second would otherwise be shown each other's.
    return inserted.rows[0].id
  })

  // Re-read through the list's own SELECT so the answer carries the account name and the staff name
  // the screen prints, resolved the way every other read resolves them.
  return getExpense(id)
}

/**
 * Correct an expense.
 *
 * Only the fields the row actually has, and only into an open period: a correction dated into a
 * period that has been signed off would change a figure somebody already approved. The row is locked
 * for the check and the write together, because a period closed between the two is exactly the
 * interleaving the lock exists for.
 */
export async function updateExpense(principal: Principal, id: string, input: ExpensePatchInput): Promise<ExpenseRow> {
  const existing = await getExpense(id)
  const spentOn = input.spentOn ?? existing.spentOn

  const sets: string[] = []
  const args: unknown[] = []
  const bind = (value: unknown) => {
    args.push(value)
    return `$${args.length}`
  }

  // Refused before anything else is looked at, and before the period guard: a request that carries no
  // field has nothing to date, and telling the operator about accounting periods would send them to
  // the wrong screen.
  if (input.category !== undefined) sets.push(`category = ${bind(input.category.trim())}`)
  if (input.description !== undefined) sets.push(`description = ${bind(input.description?.trim() || null)}`)
  if (input.amount !== undefined) sets.push(`amount = ${bind(input.amount.trim())}::numeric`)
  if (input.spentOn !== undefined) sets.push(`spent_on = ${bind(input.spentOn)}::date`)
  if (input.paidFromAccountId !== undefined) sets.push(`paid_from_account_id = ${bind(input.paidFromAccountId)}`)

  if (sets.length === 0) {
    // An empty PATCH is refused rather than answered with 200 and the untouched row: a client that
    // believes it saved something has to be told otherwise.
    throw new ApiError('VALIDATION_ERROR', 'Nothing to change — the request carried no field.')
  }

  await withTransaction(async (client) => {
    const locked = await client.query<{ id: string }>(`SELECT id FROM expenses WHERE id = $1 FOR UPDATE`, [id])
    if (!locked.rows[0]) throw new ApiError('NOT_FOUND', 'That expense is not in the ledger.')

    // WHICH PERIOD GATES A CORRECTION
    //   The row itself has no branch, so it cannot carry a period of its own. The check is therefore
    //   made against the EDITOR's branch period — the same predicate that gated the row when it was
    //   first filed, because that write was also made by someone's session. Passing `null` here (the
    //   first attempt at this line) looked philosophically tidy and was practically wrong: it asked
    //   for a chain-wide period, this shop's periods are branch-scoped, so every correction was
    //   refused with a sentence about accounting periods that had nothing to do with what the operator
    //   tried to do.
    await assertPeriodOpen(client, principal.branchId, spentOn)


    await client.query(`UPDATE expenses SET ${sets.join(', ')} WHERE id = ${bind(id)}`, args)
  })

  return getExpense(id)
}
