import 'server-only'

import { query, withTransaction } from '../db/pool'
import { ApiError } from '../http/errors'
import { posAuditIn } from '../audit'
import type { Principal } from '../security/session'
import type { HoldCreateInput, HoldListQuery } from '../contracts/holds'

/**
 * Parked carts on the baseline's `pos_holds`.
 *
 * There is no branch column, so a hold is scoped through its terminal — which is the right shape
 * anyway: a cart belongs to a till, and a till belongs to a branch.
 *
 * `hold_number` is a per-terminal counter (1, 2, 3 on the receipt slip). `UNIQUE (terminal_id,
 * hold_number)` is the guard; the read-then-insert above it is only the usual case, so the insert
 * is retried once when two tills collide on the same number.
 */

const SELECT_TERMINAL = `
  SELECT id, name, hold_expiry_minutes, default_customer_name
    FROM pos_terminals
   WHERE id = $1 AND branch_id = $2 AND is_active`

const SELECT_CUSTOMER = `SELECT id, name FROM customers WHERE id = $1`

const INSERT_HOLD = `
  INSERT INTO pos_holds (terminal_id, hold_number, staff_id, customer_id, customer_name, lines, expires_at)
  SELECT $1,
         (SELECT coalesce(max(h.hold_number), 0) + 1 FROM pos_holds h WHERE h.terminal_id = $1),
         $2, $3, $4, $5::jsonb,
         CASE WHEN $6::int IS NULL THEN NULL ELSE now() + make_interval(mins => $6::int) END
  RETURNING id, terminal_id, hold_number, staff_id, customer_id, customer_name, lines, created_at, expires_at`

const SELECT_HOLD = `
  SELECT h.id, h.terminal_id, h.hold_number, h.staff_id, st.name AS staff_name,
         h.customer_id, h.customer_name, h.lines, h.created_at, h.expires_at
    FROM pos_holds h
    JOIN pos_terminals t ON t.id = h.terminal_id
    LEFT JOIN staff st ON st.id = h.staff_id
   WHERE h.id = $1 AND t.branch_id = $2`

const LIST_HOLDS = `
  SELECT h.id, h.terminal_id, h.hold_number, h.staff_id, st.name AS staff_name,
         h.customer_id, h.customer_name, h.lines, h.created_at, h.expires_at
    FROM pos_holds h
    JOIN pos_terminals t ON t.id = h.terminal_id
    LEFT JOIN staff st ON st.id = h.staff_id
   WHERE h.terminal_id = $1 AND t.branch_id = $2
     AND (h.expires_at IS NULL OR h.expires_at > now())
   ORDER BY h.created_at DESC, h.id DESC
   LIMIT $3`

const DELETE_HOLD = `
  DELETE FROM pos_holds h
   USING pos_terminals t
   WHERE h.id = $1 AND t.id = h.terminal_id AND t.branch_id = $2
   RETURNING h.id, h.hold_number, h.terminal_id`

export type HoldLine = {
  productId: string
  name: string
  quantity: string
  unitPrice: string
  lineTotal: string
}

export type HeldCart = {
  id: string
  terminalId: string
  holdNumber: number
  staffId: string | null
  staffName: string | null
  customerId: string | null
  customerName: string
  /** Stored priced at hold time. The sale that follows is priced by the server, not here. */
  lines: unknown[]
  createdAt: string
  expiresAt: string | null
}

type HoldRow = {
  id: string
  terminal_id: string
  hold_number: number
  staff_id: string | null
  staff_name?: string | null
  customer_id: string | null
  customer_name: string
  lines: unknown[]
  created_at: Date
  expires_at: Date | null
}

const asHold = (row: HoldRow): HeldCart => ({
  id: row.id,
  terminalId: row.terminal_id,
  holdNumber: row.hold_number,
  staffId: row.staff_id,
  staffName: row.staff_name ?? null,
  customerId: row.customer_id,
  customerName: row.customer_name,
  lines: Array.isArray(row.lines) ? row.lines : [],
  createdAt: row.created_at.toISOString(),
  expiresAt: row.expires_at ? row.expires_at.toISOString() : null,
})

export async function createHold(principal: Principal, input: HoldCreateInput): Promise<HeldCart> {
  return withTransaction(async (client) => {
    const terminal = await client.query<{
      id: string
      name: string
      hold_expiry_minutes: number
      default_customer_name: string
    }>(SELECT_TERMINAL, [input.terminalId, principal.branchId])
    const till = terminal.rows[0]
    if (!till) throw new ApiError('NOT_FOUND', 'That terminal is not known to this branch.')

    // The label comes from the customer row, or from the till's own configured walk-in name —
    // never from the request. A cart labelled with a name the caller typed is a cart that can be
    // attached to somebody who was not there.
    let customerName = till.default_customer_name
    if (input.customerId) {
      const customer = await client.query<{ id: string; name: string }>(SELECT_CUSTOMER, [input.customerId])
      const found = customer.rows[0]
      if (!found) throw new ApiError('NOT_FOUND', 'That customer is not in the register.')
      customerName = found.name
    }

    const args = [
      till.id,
      principal.staffId,
      input.customerId ?? null,
      customerName,
      JSON.stringify(input.lines),
      till.hold_expiry_minutes,
    ]
    let hold: HoldRow | null = null
    for (let attempt = 0; attempt < 2 && !hold; attempt += 1) {
      try {
        hold = (await client.query<HoldRow>(INSERT_HOLD, args)).rows[0] ?? null
      } catch (error) {
        const pg = error as { code?: string; constraint?: string }
        // Only the number collision is retryable; anything else is the caller's problem to see.
        if (pg.code !== '23505' || attempt === 1) {
          if (pg.code === '23505') throw new ApiError('CONFLICT', 'Two carts were parked on this till at once. Try again.')
          throw error
        }
      }
    }
    if (!hold) throw new ApiError('CONFLICT', 'Two carts were parked on this till at once. Try again.')
    await posAuditIn(client, {
      terminalId: till.id,
      branchId: principal.branchId,
      kind: 'hold',
      actorId: principal.staffId,
      actorName: principal.name,
      reference: hold.id,
      detail: `Cart ${hold.hold_number} parked for ${customerName} with ${input.lines.length} line(s).`,
    })
    return asHold(hold)
  })
}

export async function listHolds(principal: Principal, params: HoldListQuery): Promise<HeldCart[]> {
  const terminal = await query<{ id: string }>(SELECT_TERMINAL, [params.terminalId, principal.branchId])
  if (!terminal.rowCount) throw new ApiError('NOT_FOUND', 'That terminal is not known to this branch.')

  const rows = await query<HoldRow>(LIST_HOLDS, [params.terminalId, principal.branchId, params.limit])
  return rows.rows.map(asHold)
}

/** Reading a cart back is the resume, and the resume is worth a line in the counter's log. */
export async function resumeHold(principal: Principal, holdId: string): Promise<HeldCart> {
  return withTransaction(async (client) => {
    const found = await client.query<HoldRow & { staff_name: string | null }>(SELECT_HOLD, [holdId, principal.branchId])
    const row = found.rows[0]
    if (!row) throw new ApiError('NOT_FOUND', 'That cart is not at this branch.')
    if (row.expires_at && row.expires_at.getTime() < Date.now()) {
      throw new ApiError('CONFLICT', 'That cart expired. Park it again.')
    }

    await posAuditIn(client, {
      terminalId: row.terminal_id,
      branchId: principal.branchId,
      kind: 'resume',
      actorId: principal.staffId,
      actorName: principal.name,
      reference: row.id,
      detail: `Cart ${row.hold_number} for ${row.customer_name} resumed.`,
    })
    return asHold(row)
  })
}

export async function discardHold(principal: Principal, holdId: string): Promise<{ id: string; holdNumber: number }> {
  const removed = await query<{ id: string; hold_number: number; terminal_id: string }>(DELETE_HOLD, [
    holdId,
    principal.branchId,
  ])
  const row = removed.rows[0]
  if (!row) throw new ApiError('NOT_FOUND', 'That cart is not at this branch.')
  return { id: row.id, holdNumber: row.hold_number }
}
