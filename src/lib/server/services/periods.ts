import 'server-only'

// The two calendars the bookkeeping obeys.
//
// `accounting_periods` is the branch-scoped write gate: one row per (branch or chain, window) with
// `status` open|closed|reopened, and an EXCLUDE constraint that stops two periods overlapping for
// the same scope. Every money write in this backend asks it the same question — is this day still
// writable — and this file is the one place the accounting module asks it.
//
// `fiscal_periods` is a different thing: a chain-wide year or quarter with no branch and no status,
// only `closed_at`, and it is what `journal_entries.period_id` points at. An entry that lands in a
// fiscal period which has been closed is a posting into a signed-off year, so the journal checks
// that one too. Keeping the two apart matters: they have different columns, different keys and
// different meanings, and a "period" abstraction covering both would eventually let a write past one
// gate by asking the other.
//
// WHY THIS FILE IS NEW INSTEAD OF A REFACTOR
//   The same predicate already exists inline in `sales.ts`, `returns.ts`, `purchase-documents.ts` and
//   `expenses.ts` — four copies written before anyone proposed a fifth. Consolidating those four here
//   is the right change, but it is a change to four proven money paths, and it does not belong in the
//   diff that introduces the general ledger. New code calls this; the four copies are listed here so
//   the next person to touch one of them moves it rather than adding a sixth.

import type { PoolClient } from 'pg'
import { query, withTransaction } from '../db/pool'
import { auditIn } from '../audit'
import { ApiError } from '../http/errors'
import { localDay } from '../../dates'
import type { Principal } from '../security/session'
import type { PeriodCreateInput } from '../contracts/periods'

/**
 * Refuse a date inside a period that has been signed off.
 *
 * `branch_id IS NULL` is a chain-wide period and covers every branch; a branch's own period wins when
 * both exist, hence `ORDER BY branch_id NULLS LAST`. Pass the *writer's* branch: a row with no branch
 * of its own (an expense, a journal entry) is still written by someone at some branch, and asking
 * for a chain-wide period in a shop whose periods are branch-scoped refuses every write with a
 * sentence about accounting periods that has nothing to do with what the operator tried to do.
 */
export async function assertPeriodOpen(client: PoolClient, branchId: string | null, day: string): Promise<void> {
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

export type FiscalPeriod = { id: string; name: string; closedAt: string | null }

/**
 * The `fiscal_periods` row an entry dated `day` belongs to, if any.
 *
 * Nullable on purpose: `journal_entries.period_id` is a nullable FK, so an entry in a shop that has
 * not defined fiscal years still posts — it just has no period stamped on it. What this read exists to
 * catch is the other case: a period that exists and has been closed.
 */
export async function fiscalPeriodContaining(client: PoolClient, day: string): Promise<FiscalPeriod | null> {
  const period = await client.query<{ id: string; name: string; closed_at: Date | null }>(
    `SELECT id, name, closed_at FROM fiscal_periods
      WHERE $1::date >= starts_on AND $1::date <= ends_on
      ORDER BY starts_on
      LIMIT 1`,
    [day],
  )
  const row = period.rows[0]
  if (!row) return null
  return { id: row.id, name: row.name, closedAt: row.closed_at ? row.closed_at.toISOString() : null }
}

/** Every accounting period, newest window first — what the periods screen lists. */
export async function listAccountingPeriods(): Promise<
  { id: string; branchId: string | null; branchName: string | null; startsOn: string; endsOn: string; status: string; closedAt: string | null; reopenedAt: string | null; closedByName: string | null }[]
> {
  const rows = await query<{
    id: string
    branch_id: string | null
    branch_name: string | null
    starts_on: string
    ends_on: string
    status: string
    closed_at: Date | null
    reopened_at: Date | null
    closed_by_name: string | null
  }>(
    `SELECT p.id, p.branch_id, b.name AS branch_name,
            to_char(p.starts_on, 'YYYY-MM-DD') AS starts_on,
            to_char(p.ends_on, 'YYYY-MM-DD') AS ends_on,
            p.status, p.closed_at, p.reopened_at, closer.name AS closed_by_name
       FROM accounting_periods p
       LEFT JOIN branches b ON b.id = p.branch_id
       LEFT JOIN staff closer ON closer.id = p.closed_by
      ORDER BY p.starts_on DESC, b.name NULLS FIRST
      LIMIT 240`,
  )
  return rows.rows.map((row) => ({
    id: row.id,
    branchId: row.branch_id,
    branchName: row.branch_name,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    status: row.status,
    closedAt: row.closed_at ? row.closed_at.toISOString() : null,
    reopenedAt: row.reopened_at ? row.reopened_at.toISOString() : null,
    closedByName: row.closed_by_name,
  }))
}




// Opening, closing, reopening. Rules and the reopen decision: docs/accounting-periods.md

export type PeriodState = { id: string; status: string; closedAt: string | null; reopenedAt: string | null }

export async function createPeriod(principal: Principal, input: PeriodCreateInput): Promise<{ id: string }> {
  return withTransaction(async (client) => {
    const inserted = await client
      .query<{ id: string }>(
        `INSERT INTO accounting_periods (branch_id, starts_on, ends_on)
         VALUES ($1, $2::date, $3::date) RETURNING id`,
        [input.branchId ?? null, input.startsOn, input.endsOn],
      )
      .catch((error: unknown) => {
        const pg = error as { code?: string }
        if (pg.code === '23P01') {
          throw new ApiError('CONFLICT', `Another period already covers part of ${input.startsOn} to ${input.endsOn} for that scope. Periods cannot overlap: one day would belong to two books.`)
        }
        if (pg.code === '23503') throw new ApiError('VALIDATION_ERROR', 'That branch does not exist.')
        throw error
      })
    const { id } = inserted.rows[0]
    await auditIn(client, {
      staffId: principal.staffId,
      action: 'accounting.period_opened',
      target: `accounting_period:${id}`,
      metadata: { ...input },
    })
    return { id }
  })
}


/** One guarded UPDATE for both directions: the loser of a race matches no row and is told why. */
async function transition(principal: Principal, id: string, to: 'closed' | 'open'): Promise<PeriodState> {
  const sql =
    to === 'closed'
      ? `UPDATE accounting_periods SET status = 'closed', closed_at = now(), closed_by = $2
          WHERE id = $1 AND status = 'open' RETURNING closed_at, reopened_at`
      : `UPDATE accounting_periods SET status = 'open', reopened_at = now(), reopened_by = $2
          WHERE id = $1 AND status = 'closed' RETURNING closed_at, reopened_at`
  return withTransaction(async (client) => {
    const moved = await client.query<{ closed_at: Date | null; reopened_at: Date | null }>(sql, [id, principal.staffId])
    const row = moved.rows[0]
    if (!row) {
      const current = await client.query<{ status: string }>('SELECT status FROM accounting_periods WHERE id = $1', [id])
      if (!current.rows[0]) throw new ApiError('NOT_FOUND', 'There is no accounting period with that id.')
      throw new ApiError('CONFLICT', to === 'closed' ? 'That period is already closed.' : 'Only a closed period can be reopened; this one is open.')
    }
    await auditIn(client, {
      staffId: principal.staffId,
      action: to === 'closed' ? 'accounting.period_closed' : 'accounting.period_reopened',
      target: `accounting_period:${id}`,
    })
    return { id, status: to, closedAt: row.closed_at?.toISOString() ?? null, reopenedAt: row.reopened_at?.toISOString() ?? null }
  })
}

export const closePeriod = (principal: Principal, id: string) => transition(principal, id, 'closed')
export const reopenPeriod = (principal: Principal, id: string) => transition(principal, id, 'open')
