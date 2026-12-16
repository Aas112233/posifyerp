import 'server-only'

// Owner's money in and out of the business. `owner_loans` is the only table that records it, so this is
// the module that reads and writes it — no second copy, no derived balance.
// Rules and the two things this module refuses to invent: docs/accounting-owner-loans.md

import { z } from 'zod'

import { auditIn } from '../audit'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import { ApiError } from '../http/errors'
import { query, withTransaction } from '../db/pool'
import type { Principal } from '../security/session'
import type { OwnerLoanCreateInput, OwnerLoanKind, OwnerLoanSearchQuery } from '../contracts/owner-loans'
import { assertPeriodOpen } from './periods'

export type OwnerLoanRow = {
  id: string
  kind: OwnerLoanKind
  /** numeric(14,2) as text. */
  amount: string
  note: string | null
  onDate: string
}

/** A page plus the window's three totals. There is no net: the schema gives 'loan' no direction. */
export type OwnerLoanWindow = CursorPage<OwnerLoanRow> & {
  totals: Record<OwnerLoanKind, string>
  windowFrom: string | null
  windowTo: string | null
}

const loanCursorSchema = z.object({ onDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u), id: z.uuid() })

export async function listOwnerLoans(params: OwnerLoanSearchQuery): Promise<OwnerLoanWindow> {
  const cursor = params.cursor ? loanCursorSchema.parse(decodeCursor(params.cursor, loanCursorSchema)) : null
  const rows = await query<{ id: string; kind: OwnerLoanKind; amount: string; note: string | null; on_date: string }>(
    `SELECT id, kind, amount::text, note, to_char(on_date, 'YYYY-MM-DD') AS on_date
       FROM owner_loans
      WHERE ($1::date IS NULL OR on_date >= $1::date)
        AND ($2::date IS NULL OR on_date <= $2::date)
        AND ($3::date IS NULL OR (on_date, id) < ($3::date, $4::uuid))
      ORDER BY on_date DESC, id DESC
      LIMIT $5`,
    [params.from ?? null, params.to ?? null, cursor?.onDate ?? null, cursor?.id ?? null, params.limit + 1],
  )

  const totals = await query<{ in_total: string; out_total: string; loan_total: string }>(
    `SELECT coalesce(sum(amount) FILTER (WHERE kind = 'in'), 0)::numeric(14,2)::text AS in_total,
            coalesce(sum(amount) FILTER (WHERE kind = 'out'), 0)::numeric(14,2)::text AS out_total,
            coalesce(sum(amount) FILTER (WHERE kind = 'loan'), 0)::numeric(14,2)::text AS loan_total
       FROM owner_loans
      WHERE ($1::date IS NULL OR on_date >= $1::date)
        AND ($2::date IS NULL OR on_date <= $2::date)`,
    [params.from ?? null, params.to ?? null],
  )
  const sum = totals.rows[0]

  return {
    ...toCursorPage(
      rows.rows.map((row) => ({ id: row.id, kind: row.kind, amount: row.amount, note: row.note, onDate: row.on_date })),
      params.limit,
      (row) => encodeCursor({ onDate: row.onDate, id: row.id }),
    ),
    totals: { in: sum.in_total, out: sum.out_total, loan: sum.loan_total },
    windowFrom: params.from ?? null,
    windowTo: params.to ?? null,
  }
}


async function getRow(id: string): Promise<OwnerLoanRow> {
  const found = await query<{ id: string; kind: OwnerLoanKind; amount: string; note: string | null; on_date: string }>(
    `SELECT id, kind, amount::text, note, to_char(on_date, 'YYYY-MM-DD') AS on_date FROM owner_loans WHERE id = $1`,
    [id],
  )
  const row = found.rows[0]
  if (!row) throw new ApiError('NOT_FOUND', 'There is no entry with that id.')
  return { id: row.id, kind: row.kind, amount: row.amount, note: row.note, onDate: row.on_date }
}


export async function createOwnerLoan(principal: Principal, input: OwnerLoanCreateInput): Promise<OwnerLoanRow> {
  const id = await withTransaction(async (client) => {
    await assertPeriodOpen(client, principal.branchId, input.onDate)
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO owner_loans (kind, amount, note, on_date)
           VALUES ($1, $2::numeric, NULLIF($3, ''), $4::date)
           RETURNING id`,
      [input.kind, input.amount, input.note?.trim() ?? '', input.onDate],
    )
    await auditIn(client, {
      staffId: principal.staffId,
      action: 'owner_loan.created',
      target: `owner_loan:${inserted.rows[0].id}`,
      metadata: { kind: input.kind, amount: input.amount, onDate: input.onDate },
    })
    return inserted.rows[0].id
  })
  return getRow(id)
}


/**
 * Deleting is the only correction this table can express: no column marks a row amended. The period guard
 * runs on the ROW's date, because DELETE consults no trigger of its own and money must not be removable
 * from books that are already closed.
 */
export async function deleteOwnerLoan(principal: Principal, id: string): Promise<{ id: string }> {
  return withTransaction(async (client) => {
    const locked = await client.query<{ on_date: Date }>('SELECT on_date FROM owner_loans WHERE id = $1 FOR UPDATE', [id])
    const row = locked.rows[0]
    if (!row) throw new ApiError('NOT_FOUND', 'There is no entry with that id.')
    const onDate = `${row.on_date.getFullYear()}-${String(row.on_date.getMonth() + 1).padStart(2, '0')}-${String(row.on_date.getDate()).padStart(2, '0')}`
    await assertPeriodOpen(client, principal.branchId, onDate)
    await client.query('DELETE FROM owner_loans WHERE id = $1', [id])
    await auditIn(client, {
      staffId: principal.staffId,
      action: 'owner_loan.deleted',
      target: `owner_loan:${id}`,
      metadata: { onDate },
    })
    return { id }
  })
}
