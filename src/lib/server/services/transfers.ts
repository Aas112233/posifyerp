import 'server-only'

// Stock transfers: one document, two warehouses, both legs or neither.
//
// THE HALF-TRANSFER IS THE BUG THIS FILE EXISTS TO PREVENT
//   A transfer is two stock movements that only mean anything together: out of the
//   origin, into the destination, under one reference. Written as two calls from a
//   screen, a crash between them leaves stock that left one shelf and arrived
//   nowhere — and the only trace is a ledger that no longer adds up. So both legs are
//   posted inside ONE transaction, and the reference that ties them together is
//   allocated by the database in that same transaction.
//
// WHY THE ORIGIN IS NOT IN THE BODY
//   `fromBranchId` is the caller's session branch, full stop. A body field naming the
//   origin would let any operator ship another shop's stock to themselves, and no
//   permission in the catalogue says "may move stock out of a branch you do not
//   belong to". The DESTINATION is required input, because naming a branch that is
//   not yours is the entire purpose of the document.
//
// UNITS: CONVERTED ONCE, ON THE WAY IN
//   `quantity` arrives as the operator typed it, with the unit they typed it in. The
//   line stores BASE units plus the unit snapshot the paper needs ("2 Carton ×24"),
//   so reprinting a transfer after the packaging changed still shows what was sent.
//   Nothing downstream converts again: the stock check, the postings and the stored
//   line all speak base units.
//
// STATE: RECEIVED IN ONE STEP, REQUESTED VIA THE REQUEST ENDPOINTS
//   A transfer posted to /transfers has already happened by the time it is saved and is
//   stored `received` — goods and paperwork travel together on that path. The requests
//   screen's lifecycle lives on the request endpoints at the bottom of this file: a
//   request moves nothing and verifies nothing against the shelf; approval by the ORIGIN
//   does both, under the request's own reference. What stays forbidden is the half-state:
//   a transfer that says "requested" while the stock has already moved is worse than no
//   state at all.

import type { PoolClient } from 'pg'
import { query, withTransaction } from '../db/pool'
import { auditIn } from '../audit'
import { ApiError } from '../http/errors'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import { PERMISSION, listAllows } from '@/lib/permission-match'
import { rolesHolding } from '../security/rbac'
import type { Principal } from '../security/session'
import type { TransferCreateInput, TransferSearchQuery } from '../contracts/inventory'
import type { TransferRequestInput } from '../contracts/counts'
import { localDay, nextReference, postStock, resolveUnit, sumBaseQuantities, toBaseQuantity } from './stock'
import { z } from 'zod'

const transferCursorSchema = z.object({
  createdAt: z.string().min(10),
  id: z.string().uuid(),
})

export type TransferSummary = {
  id: string
  reference: string
  /** `YYYY-MM-DD`. The day the goods moved, which is not always the day it was keyed. */
  transferredOn: string
  createdAt: string
  state: 'draft' | 'requested' | 'approved' | 'shipped' | 'received' | 'declined'
  notes: string | null
  fromBranchId: string
  fromBranchName: string | null
  toBranchId: string
  toBranchName: string | null
  createdBy: string | null
  creatorName: string | null
  lineCount: number
}

export type TransferDetail = TransferSummary & {
  lines: {
    productId: string
    productName: string
    sku: string
    /** Base units. The figure the ledger and the shelf both agree on. */
    quantity: string
    /** The unit the operator typed in, when it was not the base unit. */
    unitName: string | null
    fraction: string | null
    baseUnitName: string | null
  }[]
}

type TransferRow = {
  id: string
  reference: string
  transferred_on: string
  created_at: Date
  state: TransferSummary['state']
  notes: string | null
  from_branch_id: string
  from_branch_name: string | null
  to_branch_id: string
  to_branch_name: string | null
  created_by: string | null
  creator_name: string | null
  line_count: string
}

const asSummary = (row: TransferRow): TransferSummary => ({
  id: row.id,
  reference: row.reference,
  transferredOn: row.transferred_on,
  createdAt: row.created_at.toISOString(),
  state: row.state,
  notes: row.notes,
  fromBranchId: row.from_branch_id,
  fromBranchName: row.from_branch_name,
  toBranchId: row.to_branch_id,
  toBranchName: row.to_branch_name,
  createdBy: row.created_by,
  creatorName: row.creator_name,
  lineCount: Number(row.line_count),
})

const LIST_SELECT = `
  SELECT t.id,
         t.reference,
         -- Formatted by the database. A date column arrives as a Date at local
         -- midnight, and toISOString() on that in UTC+3 prints the previous day.
         to_char(t.transferred_on, 'YYYY-MM-DD') AS transferred_on,
         t.created_at,
         t.state,
         t.notes,
         t.from_branch_id,
         fb.name AS from_branch_name,
         t.to_branch_id,
         tb.name AS to_branch_name,
         t.created_by,
         st.name AS creator_name,
         COALESCE(li.line_count, 0) AS line_count
    FROM stock_transfers t
    LEFT JOIN branches fb ON fb.id = t.from_branch_id
    LEFT JOIN branches tb ON tb.id = t.to_branch_id
    LEFT JOIN staff st ON st.id = t.created_by
    LEFT JOIN LATERAL (
      SELECT count(*) AS line_count FROM stock_transfer_lines tl WHERE tl.transfer_id = t.id
    ) li ON true`

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/**
 * Transfers touching the caller's branch, in either direction.
 *
 * A transfer belongs to two branches, so "mine" is `from = mine OR to = mine`. That
 * is also why the index pair added in 0011 exists: the planner can BitmapOr two
 * branch indexes instead of scanning every transfer the chain has ever made.
 */
export async function listTransfers(
  principal: Principal,
  params: TransferSearchQuery,
): Promise<CursorPage<TransferSummary>> {
  const cursor = params.cursor
    ? transferCursorSchema.parse(decodeCursor(params.cursor, transferCursorSchema))
    : null

  const rows = await query<TransferRow>(
    `${LIST_SELECT}
      WHERE (t.from_branch_id = $1 OR t.to_branch_id = $1)
        AND ($2::transfer_state IS NULL OR t.state = $2::transfer_state)
        AND ($3::timestamptz IS NULL OR (t.created_at, t.id) < ($3::timestamptz, $4::uuid))
      ORDER BY t.created_at DESC, t.id DESC
      LIMIT $5`,
    [principal.branchId, params.state ?? null, cursor?.createdAt ?? null, cursor?.id ?? null, params.limit + 1],
  )

  return toCursorPage(rows.rows.map(asSummary), params.limit, (row) =>
    encodeCursor({ createdAt: row.createdAt, id: row.id }),
  )
}

export async function getTransfer(principal: Principal, id: string): Promise<TransferDetail> {
  const header = await query<TransferRow>(
    `${LIST_SELECT} WHERE t.id = $1 AND (t.from_branch_id = $2 OR t.to_branch_id = $2)`,
    [id, principal.branchId],
  )
  const row = header.rows[0]
  if (!row) throw new ApiError('NOT_FOUND', 'That transfer is not here. It may belong to other branches.')

  const lines = await query<{
    product_id: string
    product_name: string
    sku: string
    quantity: string
    unit_name: string | null
    fraction: string | null
    base_unit_name: string | null
  }>(
    `SELECT tl.product_id, p.name AS product_name, p.sku, tl.quantity::text,
            tl.unit_name, tl.fraction::text AS fraction, tl.base_unit_name
       FROM stock_transfer_lines tl
       JOIN products p ON p.id = tl.product_id
      WHERE tl.transfer_id = $1
      ORDER BY p.name, p.sku`,
    [id],
  )

  return {
    ...asSummary(row),
    lines: lines.rows.map((line) => ({
      productId: line.product_id,
      productName: line.product_name,
      sku: line.sku,
      quantity: line.quantity,
      unitName: line.unit_name,
      fraction: line.fraction,
      baseUnitName: line.base_unit_name,
    })),
  }
}

// ---------------------------------------------------------------------------
// Creating
// ---------------------------------------------------------------------------

type PreparedLine = {
  productId: string
  /** Base units, already multiplied by the unit's fraction. */
  quantity: string
  unitName: string | null
  unitId: string | null
  fraction: string
  baseUnitName: string | null
}

/**
 * Moves stock between two branches as one document.
 *
 * ORDER OF WORK, AND WHY
 *   1. Validate the date and the branches — cheap, and a refusal here writes nothing.
 *   2. Resolve every unit and convert once.
 *   3. Check the ORIGIN against the aggregate per product, so the refusal names every
 *      short item instead of whichever line happened to be posted first.
 *   4. Allocate the reference from the database's counter.
 *   5. Insert the header, insert the lines, post both legs.
 *   Steps 4–5 are one transaction: a reference that is handed out and then abandoned
 *   leaves a gap on the paper, and a header without legs is a transfer that moved
 *   nothing while claiming to have moved something.
 *
 * The check in step 3 is not the concurrency guard — `postStock`'s UPDATE is. Two
 * operators sending the last carton at the same second both pass step 3 and only one
 * passes the UPDATE; the loser's transaction rolls back with no header, no reference
 * and no movement.
 */
export async function createTransfer(
  principal: Principal,
  input: TransferCreateInput,
): Promise<TransferDetail> {
  const today = localDay()
  const transferredOn = input.transferredOn ?? today

  if (transferredOn > today) {
    throw new ApiError('VALIDATION_ERROR', 'A transfer cannot be dated in the future.')
  }
  if (input.toBranchId === principal.branchId) {
    throw new ApiError('VALIDATION_ERROR', 'Origin and destination must be different branches.')
  }

  if (transferredOn !== today) {
    if (!listAllows(principal.permissions, PERMISSION.inventoryBackdate)) {
      throw ApiError.forbidden(PERMISSION.inventoryBackdate, await rolesHolding(PERMISSION.inventoryBackdate))
    }
  }

  const id = await withTransaction(async (client) => {
    const destination = await client.query<{ id: string; name: string }>(
      `SELECT id, name FROM branches WHERE id = $1`,
      [input.toBranchId],
    )
    const to = destination.rows[0]
    if (!to) throw new ApiError('VALIDATION_ERROR', 'That destination branch does not exist.')

    const lines = await prepareLines(client, input)
    await assertOriginCanShip(client, principal.branchId, lines)

    const reference = await nextReference(client, 'TRF', transferredOn)

    const header = await client.query<{ id: string }>(
      `INSERT INTO stock_transfers
           (reference, from_branch_id, to_branch_id, state, notes, created_by, transferred_on)
       VALUES ($1, $2, $3, 'received', $4, $5, $6::date)
       RETURNING id`,
      [reference, principal.branchId, to.id, input.notes?.trim() || null, principal.staffId, transferredOn],
    )
    const transferId = header.rows[0]!.id

    for (const line of lines) {
      await client.query(
        `INSERT INTO stock_transfer_lines
             (transfer_id, product_id, quantity, unit_id, unit_name, fraction, base_unit_name)
         VALUES ($1, $2, $3::numeric, $4, $5, $6::numeric, $7)`,
        [
          transferId,
          line.productId,
          line.quantity,
          // The snapshot, not a join: a reprint must show the packaging of the day,
          // even after the product is re-packed or the unit renamed.
          line.unitId,
          line.unitName,
          line.fraction,
          line.baseUnitName,
        ],
      )
    }

    await postLegs(client, {
      staffId: principal.staffId,
      fromBranchId: principal.branchId,
      fromBranchName: await branchName(client, principal.branchId),
      toBranchId: to.id,
      toBranchName: to.name,
      reference,
      notes: input.notes,
      lines,
    })

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'inventory.transfer_created',
      target: `stock_transfer:${transferId}`,
      metadata: {
        reference,
        transferredOn,
        from: principal.branchId,
        to: to.id,
        lines: lines.length,
        baseQuantity: sumBaseQuantities(lines.map((line) => line.quantity)),
      },
    })

    return transferId
  })

  // After the commit: `getTransfer` reads through the pool, so inside the transaction
  // it would be a different connection that cannot see these rows yet.
  return getTransfer(principal, id)
}

/**
 * Converts every line to base units and keeps the snapshot the paper needs.
 *
 * A unit the product is not stocked in is refused by `resolveUnit`, not read as the
 * base unit: "5 Carton" quietly becoming "5 Piece" is a 24x error that looks plausible
 * on every screen afterwards.
 */
async function prepareLines(
  client: PoolClient,
  input: { lines: { productId: string; quantity: number; unitId?: string | null }[] },
): Promise<PreparedLine[]> {
  const prepared: PreparedLine[] = []
  for (const line of input.lines) {
    const unit = await resolveUnit(client, line.productId, line.unitId)
    prepared.push({
      productId: line.productId,
      quantity: toBaseQuantity(line.quantity, unit.fraction),
      unitId: unit.unitId,
      unitName: unit.unitName,
      fraction: unit.fraction,
      baseUnitName: unit.baseUnitName,
    })
  }
  return prepared
}

/**
 * Refuses the whole document if the origin cannot cover it, naming every short item.
 *
 * Aggregated per product before comparing: two lines of the same product would each
 * pass against the same starting balance, and the transfer would send more than the
 * shelf holds. The contract already refuses duplicate products, so this is belt and
 * braces for the aggregate arithmetic - and it is the place that would have to change
 * if that rule ever relaxes.
 */
async function assertOriginCanShip(
  client: PoolClient,
  originBranchId: string,
  lines: PreparedLine[],
): Promise<void> {
  const wanted = new Map<string, string[]>()
  for (const line of lines) {
    wanted.set(line.productId, [...(wanted.get(line.productId) ?? []), line.quantity])
  }

  const rows = await client.query<{ id: string; name: string; on_hand: string }>(
    `SELECT p.id, p.name, COALESCE(sl.on_hand, 0)::text AS on_hand
       FROM products p
       LEFT JOIN stock_levels sl ON sl.product_id = p.id AND sl.branch_id = $2
      WHERE p.id = ANY($1::uuid[])`,
    [[...wanted.keys()], originBranchId],
  )
  const available = new Map(rows.rows.map((row) => [row.id, row]))

  const problems = [...wanted].flatMap(([productId, quantities]) => {
    const needed = Number(sumBaseQuantities(quantities))
    const row = available.get(productId)
    if (needed <= Number(row?.on_hand ?? 0)) return []
    return [`${row?.name ?? 'That product'}: ${row?.on_hand ?? '0'} here, ${needed} asked for`]
  })

  if (problems.length) {
    throw new ApiError(
      'INSUFFICIENT_STOCK',
      `The origin cannot ship this. ${problems.join('; ')}.`,
      { details: { problems } },
    )
  }
}

/**
 * Both legs, per line, under the header's single reference.
 *
 * Out first, then in. The order is not cosmetic: the out leg is the one that can be
 * refused (the shelf is short), and doing it first means the refusal happens before
 * anything has been added anywhere. Both legs are in the caller's transaction, so a
 * failure after the first leg still leaves nothing behind.
 *
 * The destination id and both branch names are passed in, not looked up here: a query
 * per line inside the loop is a query per line at the counter, and every one of them
 * would re-read a row this transaction has not committed.
 */
async function postLegs(
  client: PoolClient,
  input: {
    staffId: string
    fromBranchId: string
    fromBranchName: string
    toBranchId: string
    toBranchName: string
    reference: string
    notes?: string
    lines: PreparedLine[]
  },
): Promise<void> {
  for (const line of input.lines) {
    // The ledger note restates what the line meant, in the packaging it was typed in,
    // so the history is readable without opening the document it points at.
    const sized =
      line.fraction !== '1'
        ? `${Number(line.quantity)} ${line.baseUnitName ?? 'units'} (${line.unitName} x${Number(line.fraction)})`
        : `${Number(line.quantity)} ${line.baseUnitName ?? 'units'}`

    await postStock(client, {
      productId: line.productId,
      branchId: input.fromBranchId,
      delta: `-${line.quantity}`,
      type: 'transfer_out',
      reference: input.reference,
      note: `Sent from ${input.fromBranchName} to ${input.toBranchName} - ${sized}${input.notes ? ` - ${input.notes.trim()}` : ''}`,
      staffId: input.staffId,
    })

    await postStock(client, {
      productId: line.productId,
      branchId: input.toBranchId,
      delta: line.quantity,
      type: 'transfer_in',
      reference: input.reference,
      note: `Received at ${input.toBranchName} from ${input.fromBranchName} - ${sized}`,
      staffId: input.staffId,
    })
  }
}

/** The branch's own name, for the ledger note. One read, inside the transaction. */
async function branchName(client: PoolClient, branchId: string): Promise<string> {
  const row = await client.query<{ name: string }>(`SELECT name FROM branches WHERE id = $1`, [branchId])
  return row.rows[0]?.name ?? 'Unknown branch'
}

// ---------------------------------------------------------------------------
// Requests: the /inventory/requests lifecycle
// ---------------------------------------------------------------------------

/**
 * Raise a transfer without moving stock.
 *
 * The request is a DOCUMENT, not a movement: no origin check, no legs, nothing on the
 * ledger. Stock is verified only when the origin approves and ships — a request is
 * usually raised the evening before the truck runs, and refusing it because today's
 * shelf is short would delete information the origin needs in the morning.
 */
export async function createTransferRequest(principal: Principal, input: TransferRequestInput): Promise<TransferDetail> {
  if (input.toBranchId === principal.branchId) {
    throw new ApiError('VALIDATION_ERROR', 'Origin and destination must be different branches.')
  }

  const id = await withTransaction(async (client) => {
    const destination = await client.query<{ id: string }>('SELECT id FROM branches WHERE id = $1', [input.toBranchId])
    if (!destination.rows[0]) throw new ApiError('VALIDATION_ERROR', 'That destination branch does not exist.')

    const lines = await prepareLines(client, input)
    const reference = await nextReference(client, 'TRF')

    const header = await client.query<{ id: string }>(
      `INSERT INTO stock_transfers
           (reference, from_branch_id, to_branch_id, state, notes, created_by, transferred_on)
       VALUES ($1, $2, $3, 'requested', $4, $5, $6::date)
       RETURNING id`,
      [
        reference,
        principal.branchId,
        input.toBranchId,
        input.notes?.trim() || null,
        principal.staffId,
        input.plannedFor ?? localDay(),
      ],
    )
    const transferId = header.rows[0]!.id

    for (const line of lines) {
      await client.query(
        `INSERT INTO stock_transfer_lines
             (transfer_id, product_id, quantity, unit_id, unit_name, fraction, base_unit_name)
         VALUES ($1, $2, $3::numeric, $4, $5, $6::numeric, $7)`,
        [transferId, line.productId, line.quantity, line.unitId, line.unitName, line.fraction, line.baseUnitName],
      )
    }

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'inventory.transfer_requested',
      target: `stock_transfer:${transferId}`,
      metadata: { reference, from: principal.branchId, to: input.toBranchId, lines: lines.length },
    })
    return transferId
  })

  return getTransfer(principal, id)
}

/**
 * Approve and ship, or refuse.
 *
 * Only the ORIGIN may approve: it is the branch whose shelf is about to drop, and a
 * destination "approving" stock it does not hold is how two shops end up arguing about a
 * number neither posted. The destination may still decline its own request.
 *
 * The `FOR UPDATE` + `WHERE state = 'requested'` pair makes double-clicking approve
 * harmless: the second click either waits for the first and then sees the sheet is no
 * longer `requested`, or it never acquired the lock and is refused with CONFLICT. The
 * goods move exactly once.
 */
export async function approveTransferRequest(principal: Principal, id: string): Promise<TransferDetail> {
  await withTransaction(async (client) => {
    const header = await client.query<{
      id: string
      reference: string
      state: string
      from_branch_id: string
      to_branch_id: string
      notes: string | null
    }>(
      `SELECT t.id, t.reference, t.state::text, t.from_branch_id, t.to_branch_id, t.notes
         FROM stock_transfers t
        WHERE t.id = $1 AND (t.from_branch_id = $2 OR t.to_branch_id = $2)
        FOR UPDATE`,
      [id, principal.branchId],
    )
    const row = header.rows[0]
    if (!row) throw new ApiError('NOT_FOUND', 'That transfer is not here. It may belong to other branches.')
    if (row.state !== 'requested') throw new ApiError('CONFLICT', `Only a pending request can be approved; this one is already ${row.state}.`)
    if (row.from_branch_id !== principal.branchId) {
      throw new ApiError('FORBIDDEN', 'Only the branch that holds the stock can approve and ship this request.')
    }

    const lines = await client.query<{
      product_id: string
      quantity: string
      unit_id: string | null
      unit_name: string | null
      fraction: string | null
      base_unit_name: string | null
    }>(
      `SELECT product_id, quantity::text, unit_id, unit_name, fraction::text, base_unit_name
         FROM stock_transfer_lines WHERE transfer_id = $1`,
      [id],
    )
    const prepared: PreparedLine[] = lines.rows.map((line) => ({
      productId: line.product_id,
      quantity: line.quantity,
      unitName: line.unit_name,
      unitId: line.unit_id,
      fraction: line.fraction ?? '1',
      baseUnitName: line.base_unit_name,
    }))

    await assertOriginCanShip(client, row.from_branch_id, prepared)

    const moved = await client.query(
      `UPDATE stock_transfers
          SET state = 'received', transferred_on = $2::date
        WHERE id = $1 AND state = 'requested'`,
      [id, localDay()],
    )
    if (!moved.rowCount) throw new ApiError('CONFLICT', 'That request changed while you were approving it. Reload and check the sheet.')

    await postLegs(client, {
      staffId: principal.staffId,
      fromBranchId: row.from_branch_id,
      fromBranchName: await branchName(client, row.from_branch_id),
      toBranchId: row.to_branch_id,
      toBranchName: await branchName(client, row.to_branch_id),
      reference: row.reference,
      notes: row.notes ?? undefined,
      lines: prepared,
    })

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'inventory.transfer_request_shipped',
      target: `stock_transfer:${id}`,
      metadata: { reference: row.reference },
    })
  })

  return getTransfer(principal, id)
}

/** Refuse a request. Nothing moved, so the only write is the paper. */
export async function declineTransferRequest(principal: Principal, id: string, reason: string): Promise<TransferDetail> {
  await withTransaction(async (client) => {
    const moved = await client.query<{ reference: string }>(
      `UPDATE stock_transfers
          SET state = 'declined',
              notes = CASE WHEN notes IS NULL OR notes = '' THEN $3 ELSE notes || ' — ' || $3 END
        WHERE id = $1
          AND state = 'requested'
          AND (from_branch_id = $2 OR to_branch_id = $2)
        RETURNING reference`,
      [id, principal.branchId, `Declined: ${reason}`],
    )
    if (!moved.rows[0]) {
      const current = await client.query<{ state: string }>(
        `SELECT state::text FROM stock_transfers WHERE id = $1 AND (from_branch_id = $2 OR to_branch_id = $2)`,
        [id, principal.branchId],
      )
      if (!current.rows[0]) throw new ApiError('NOT_FOUND', 'That transfer is not here. It may belong to other branches.')
      throw new ApiError('CONFLICT', `Only a pending request can be refused; this one is already ${current.rows[0].state}.`)
    }
    await auditIn(client, {
      staffId: principal.staffId,
      action: 'inventory.transfer_request_declined',
      target: `stock_transfer:${id}`,
      metadata: { reference: moved.rows[0].reference, reason },
    })
  })

  return getTransfer(principal, id)
}
