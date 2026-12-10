import 'server-only'

import { z } from 'zod'
import { query, withTransaction } from '../db/pool'
import { ApiError } from '../http/errors'
import { posAuditIn } from '../audit'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import type { Principal } from '../security/session'
import type { CashMovementInput, CashMovementQuery, ShiftCloseInput, ShiftOpenInput } from '../contracts/pos'

/**
 * The shift and the drawer.
 *
 * `v_pos_drawer` is the only authority on what should be in a drawer: float + `registers.cash_sales`
 * + Σ cash in − Σ cash out. A sale moves `cash_sales` and never a `cash_movements` row, so a
 * manual move here cannot double-count a tender.
 */

const SELECT_TERMINAL = `
  SELECT id, name, branch_id, is_active
    FROM pos_terminals
   WHERE id = $1`

const SELECT_OPEN_REGISTER = `
  SELECT id FROM registers WHERE terminal_id = $1 AND status = 'open'`

const INSERT_REGISTER = `
  INSERT INTO registers (branch_id, name, status, opened_by, opened_at, float_amount, terminal_id)
  VALUES ($1, $2, 'open', $3, now(), $4::numeric, $5)
  RETURNING id, terminal_id, name, status, float_amount::text AS float_amount,
            counted_cash::text AS counted_cash, opened_at`

/** Locks the shift row, so "close once" is a fact rather than a race. */
const LOCK_REGISTER = `
  SELECT id, terminal_id, name, status
    FROM registers
   WHERE id = $1 AND branch_id = $2
     FOR UPDATE`

const DRAWER_FIGURE = `
  SELECT expected_cash::text AS expected_cash,
         ($2::numeric IS NULL OR expected_cash >= $2::numeric) AS covers
    FROM v_pos_drawer
   WHERE register_id = $1`

const CLOSE_REGISTER = `
  UPDATE registers r
     SET status        = 'closed',
         closed_at     = now(),
         closed_by     = $2,
         counted_cash  = $3::numeric,
         expected_cash = d.expected_cash,
         variance      = $3::numeric - d.expected_cash
    FROM v_pos_drawer d
   WHERE r.id = $1 AND r.status = 'open' AND d.register_id = r.id
  RETURNING r.id, r.terminal_id, r.expected_cash::text AS expected_cash,
            r.counted_cash::text AS counted_cash, r.variance::text AS variance,
            CASE WHEN r.variance = 0 THEN 'balanced'
                 WHEN r.variance > 0 THEN 'over'
                 ELSE 'short' END AS balance,
            r.closed_at`

const INSERT_MOVEMENT = `
  INSERT INTO cash_movements (register_id, kind, amount, note, staff_id)
  VALUES ($1, $2, $3::numeric, $4, $5)
  RETURNING id, amount::text AS amount, created_at`

const LIST_MOVEMENTS = `
  SELECT m.id, m.register_id, m.kind, m.amount::text AS amount, m.note, m.staff_id,
         st.name AS staff_name, m.created_at
    FROM cash_movements m
    LEFT JOIN staff st ON st.id = m.staff_id
   WHERE m.register_id = $1
     AND ($2::timestamptz IS NULL OR (m.created_at, m.id) < ($2::timestamptz, $3::bigint))
   ORDER BY m.created_at DESC, m.id DESC
   LIMIT $4`

export type ShiftDrawer = {
  registerId: string
  terminalId: string | null
  name: string
  status: string
  floatAmount: string
  expectedCash: string
  countedCash: string | null
  openedAt: string
}

export type ShiftClosed = {
  registerId: string
  terminalId: string | null
  status: string
  /** From `v_pos_drawer` as it stood at the moment of closing. */
  expectedCash: string
  countedCash: string
  /** counted − expected. Negative is short, positive is over: the words are the screen's job. */
  difference: string
  closedAt: string
}

export type CashMovement = {
  id: string
  registerId: string
  direction: 'in' | 'out'
  amount: string
  reason: string | null
  staffId: string | null
  createdAt: string
  /** The drawer figure the movement left behind. */
  expectedCash: string
}

export type CashMovementRow = {
  id: string
  registerId: string
  direction: 'in' | 'out'
  amount: string
  reason: string | null
  staffId: string | null
  staffName: string | null
  createdAt: string
}

type RegisterRow = {
  id: string
  terminal_id: string | null
  name: string
  status: string
}

export async function openShift(principal: Principal, input: ShiftOpenInput): Promise<ShiftDrawer> {
  return withTransaction(async (client) => {
    const terminal = await client.query<{ id: string; name: string; branch_id: string; is_active: boolean }>(
      SELECT_TERMINAL,
      [input.terminalId],
    )
    const till = terminal.rows[0]
    // The same wording for "no such terminal" and "another branch's terminal", so ids stay unguessable.
    if (!till || till.branch_id !== principal.branchId) {
      throw new ApiError('NOT_FOUND', 'That terminal is not known to this branch.')
    }
    if (!till.is_active) throw new ApiError('CONFLICT', 'That terminal is retired. Use another till.')

    const alreadyOpen = await client.query(SELECT_OPEN_REGISTER, [till.id])
    if (alreadyOpen.rowCount) {
      throw new ApiError('SHIFT_ALREADY_OPEN', 'This till already has an open shift. Close it before opening another.')
    }

    let inserted
    try {
      inserted = await client.query<{
        id: string
        terminal_id: string | null
        name: string
        status: string
        float_amount: string
        counted_cash: string | null
        opened_at: Date
      }>(INSERT_REGISTER, [principal.branchId, input.name ?? till.name, principal.staffId, input.floatAmount, till.id])
    } catch (error) {
      // The unique index is the real guard; the check above is only the polite answer.
      const pg = error as { code?: string; constraint?: string }
      if (pg.code === '23505' && pg.constraint === 'registers_one_open_per_terminal') {
        throw new ApiError('SHIFT_ALREADY_OPEN', 'This till already has an open shift. Close it before opening another.')
      }
      throw error
    }
    const register = inserted.rows[0]

    await posAuditIn(client, {
      terminalId: till.id,
      branchId: principal.branchId,
      kind: 'shift-open',
      actorId: principal.staffId,
      actorName: principal.name,
      amount: register.float_amount,
      reference: register.id,
      detail: `Shift opened on ${till.name} with a float of ${register.float_amount}.`,
    })

    const drawer = await client.query<{ expected_cash: string }>(DRAWER_FIGURE, [register.id, null])

    return {
      registerId: register.id,
      terminalId: register.terminal_id,
      name: register.name,
      status: register.status,
      floatAmount: register.float_amount,
      expectedCash: drawer.rows[0]?.expected_cash ?? register.float_amount,
      countedCash: register.counted_cash,
      openedAt: register.opened_at.toISOString(),
    }
  })
}

export async function closeShift(principal: Principal, input: ShiftCloseInput): Promise<ShiftClosed> {
  return withTransaction(async (client) => {
    const found = await client.query<RegisterRow>(LOCK_REGISTER, [input.registerId, principal.branchId])
    const register = found.rows[0]
    if (!register) throw new ApiError('NOT_FOUND', 'That shift is not open at this branch.')
    // Re-closing would rewrite a counted figure after the money already left the counter.
    if (register.status !== 'open') throw new ApiError('SHIFT_NOT_OPEN', 'That shift is already closed.')

    const closed = await client.query<{
      id: string
      terminal_id: string | null
      expected_cash: string
      counted_cash: string
      variance: string
      balance: string
      closed_at: Date
    }>(CLOSE_REGISTER, [register.id, principal.staffId, input.countedCash])
    const row = closed.rows[0]
    if (!row) throw new ApiError('SHIFT_NOT_OPEN', 'That shift is already closed.')

    const note = input.note ? ` ${input.note}` : ''
    await posAuditIn(client, {
      terminalId: row.terminal_id,
      branchId: principal.branchId,
      kind: 'shift-close',
      actorId: principal.staffId,
      actorName: principal.name,
      amount: row.variance,
      reference: row.id,
      detail: `Drawer counted at ${row.counted_cash} against ${row.expected_cash} expected — ${row.balance}.${note}`,
    })

    return {
      registerId: row.id,
      terminalId: row.terminal_id,
      status: 'closed',
      expectedCash: row.expected_cash,
      countedCash: row.counted_cash,
      difference: row.variance,
      closedAt: row.closed_at.toISOString(),
    }
  })
}

export async function recordCashMovement(
  principal: Principal,
  input: CashMovementInput,
): Promise<CashMovement> {
  return withTransaction(async (client) => {
    const found = await client.query<RegisterRow>(LOCK_REGISTER, [input.registerId, principal.branchId])
    const register = found.rows[0]
    if (!register) throw new ApiError('NOT_FOUND', 'That drawer is not at this branch.')
    if (register.status !== 'open') {
      throw new ApiError('SHIFT_NOT_OPEN', 'That shift is closed. Open a shift before moving cash.')
    }

    const drawer = await client.query<{ expected_cash: string; covers: boolean }>(DRAWER_FIGURE, [
      register.id,
      input.direction === 'out' ? input.amount : null,
    ])
    const before = drawer.rows[0]
    if (!before) throw new ApiError('NOT_FOUND', 'That drawer is not at this branch.')
    // The comparison is done in numeric by the statement above; the table lock makes it true of the writes.
    if (input.direction === 'out' && !before.covers) {
      throw new ApiError('INSUFFICIENT_BALANCE', `The drawer holds ${before.expected_cash}. You cannot take ${input.amount} out of it.`, {
        details: { expectedCash: before.expected_cash },
      })
    }

    const inserted = await client.query<{ id: string; amount: string; created_at: Date }>(INSERT_MOVEMENT, [
      register.id,
      input.direction,
      input.amount,
      input.reason,
      principal.staffId,
    ])
    const movement = inserted.rows[0]

    await posAuditIn(client, {
      terminalId: register.terminal_id,
      branchId: principal.branchId,
      kind: input.direction === 'in' ? 'cash-in' : 'cash-out',
      actorId: principal.staffId,
      actorName: principal.name,
      amount: movement.amount,
      reference: movement.id,
      detail: `${input.direction === 'in' ? 'Cash put into' : 'Cash taken out of'} the drawer: ${input.reason}`,
    })

    const after = await client.query<{ expected_cash: string }>(DRAWER_FIGURE, [register.id, null])

    return {
      id: movement.id,
      registerId: register.id,
      direction: input.direction,
      amount: movement.amount,
      reason: input.reason,
      staffId: principal.staffId,
      createdAt: movement.created_at.toISOString(),
      expectedCash: after.rows[0]?.expected_cash ?? before.expected_cash,
    }
  })
}

/** `id` is a bigserial, so the cursor stays valid for ties on `created_at`. */
const movementCursorSchema = z.object({
  createdAt: z.string().min(10),
  id: z.string().regex(/^\d+$/),
})

export async function listCashMovements(
  principal: Principal,
  params: CashMovementQuery,
): Promise<CursorPage<CashMovementRow>> {
  const register = await query(`SELECT id FROM registers WHERE id = $1 AND branch_id = $2`, [
    params.registerId,
    principal.branchId,
  ])
  if (!register.rowCount) throw new ApiError('NOT_FOUND', 'That drawer is not at this branch.')

  const cursor = params.cursor
    ? movementCursorSchema.parse(decodeCursor(params.cursor, movementCursorSchema))
    : null

  const result = await query<{
    id: string
    register_id: string
    kind: 'in' | 'out'
    amount: string
    note: string | null
    staff_id: string | null
    staff_name: string | null
    created_at: Date
  }>(LIST_MOVEMENTS, [params.registerId, cursor?.createdAt ?? null, cursor?.id ?? null, params.limit + 1])

  const rows = result.rows.map((row) => ({
    id: row.id,
    registerId: row.register_id,
    direction: row.kind,
    amount: row.amount,
    reason: row.note,
    staffId: row.staff_id,
    staffName: row.staff_name,
    createdAt: row.created_at.toISOString(),
  }))

  return toCursorPage(rows, params.limit, (row) => encodeCursor({ createdAt: row.createdAt, id: row.id }))
}
