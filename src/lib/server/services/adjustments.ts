import 'server-only'

// Stock adjustments: the document that says "the book was wrong, here is by how much".
//
// TWO PERMISSIONS, AND WHY THEY ARE TWO
//   `inventory.adjust` lets a person raise the correction; `inventory.approve` lets a
//   person make it real. A role with only the first writes a document that moves
//   nothing until somebody else agrees — which is the entire point of having the two
//   grants in the catalogue, and is why the state machine below is not decoration.
//   A role holding both (a manager, the owner) gets the one-step behaviour they
//   expect: the document is created approved and posted in the same transaction.
//
// WHAT A PENDING ADJUSTMENT TOUCHES
//   Nothing but its own two tables. No level, no movement, no audit row claiming stock
//   moved. Approving it later posts the quantities STORED ON ITS LINES, in base units,
//   exactly once — never re-converting the unit the operator typed in, because the
//   packaging may have changed between the two events and the correction was about the
//   shelf as it was.
//
// A REASON IS REQUIRED AND IS NOT A COMMENT
//   `stock_adjustments.reason` is what an auditor reads when a unit count does not
//   reconcile. A correction without one is indistinguishable from a mistake, so the
//   contract refuses it before this file is reached.

import type { PoolClient } from 'pg'
import { query, withTransaction } from '../db/pool'
import { auditIn } from '../audit'
import { ApiError } from '../http/errors'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import { PERMISSION, listAllows } from '@/lib/permission-match'
import { rolesHolding } from '../security/rbac'
import type { Principal } from '../security/session'
import type { AdjustmentCreateInput, AdjustmentSearchQuery } from '../contracts/inventory'
import { localDay, nextReference, postStock, resolveUnit, sumBaseQuantities, toBaseQuantity } from './stock'
import { z } from 'zod'

const adjustmentCursorSchema = z.object({
  createdAt: z.string().min(10),
  id: z.string().uuid(),
})

export type AdjustmentSummary = {
  id: string
  reference: string
  /** `YYYY-MM-DD`. The business day, which is not always the day it was keyed. */
  adjustedOn: string
  createdAt: string
  state: 'draft' | 'pending' | 'approved' | 'declined'
  reason: string | null
  staffId: string | null
  staffName: string | null
  approvedBy: string | null
  approverName: string | null
  lineCount: number
  /** True when the document was keyed for an earlier day and carries a reason for it. */
  backdated: boolean
}

export type AdjustmentDetail = AdjustmentSummary & {
  backdateReason: string | null
  lines: {
    productId: string
    productName: string
    sku: string
    /** Signed base units. */
    quantityChange: string
  }[]
}

type AdjustmentRow = {
  id: string
  reference: string
  adjusted_on: string
  created_at: Date
  state: AdjustmentSummary['state']
  reason: string | null
  staff_id: string | null
  staff_name: string | null
  approved_by: string | null
  approver_name: string | null
  line_count: string
  backdate_reason: string | null
}

const asSummary = (row: AdjustmentRow): AdjustmentSummary => ({
  id: row.id,
  reference: row.reference,
  adjustedOn: row.adjusted_on,
  createdAt: row.created_at.toISOString(),
  state: row.state,
  reason: row.reason,
  staffId: row.staff_id,
  staffName: row.staff_name,
  approvedBy: row.approved_by,
  approverName: row.approver_name,
  // `count(*)` is a bigint and the driver hands bigints back as strings, so a count
  // above 2^53 cannot silently round. Converted explicitly rather than assumed.
  lineCount: Number(row.line_count),
  backdated: row.backdate_reason !== null,
})

const LIST_SELECT = `
  SELECT a.id,
         a.reference,
         -- Formatted in the database: a date column comes back as a Date at local
         -- midnight, and toISOString() on that in UTC+3 prints the previous day.
         to_char(a.adjusted_on, 'YYYY-MM-DD') AS adjusted_on,
         a.created_at,
         a.state,
         a.reason,
         a.staff_id,
         st.name AS staff_name,
         a.approved_by,
         ap.name AS approver_name,
         a.backdate_reason,
         COALESCE(li.line_count, 0) AS line_count
    FROM stock_adjustments a
    LEFT JOIN staff st ON st.id = a.staff_id
    LEFT JOIN staff ap ON ap.id = a.approved_by
    LEFT JOIN LATERAL (
      SELECT count(*) AS line_count FROM stock_adjustment_lines al WHERE al.adjustment_id = a.id
    ) li ON true`

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function listAdjustments(
  principal: Principal,
  params: AdjustmentSearchQuery,
): Promise<CursorPage<AdjustmentSummary>> {
  const cursor = params.cursor
    ? adjustmentCursorSchema.parse(decodeCursor(params.cursor, adjustmentCursorSchema))
    : null

  const rows = await query<AdjustmentRow>(
    `${LIST_SELECT}
      WHERE a.branch_id = $1
        AND ($2::adjustment_state IS NULL OR a.state = $2::adjustment_state)
        AND ($3::timestamptz IS NULL OR (a.created_at, a.id) < ($3::timestamptz, $4::uuid))
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT $5`,
    [principal.branchId, params.state ?? null, cursor?.createdAt ?? null, cursor?.id ?? null, params.limit + 1],
  )

  return toCursorPage(rows.rows.map(asSummary), params.limit, (row) =>
    encodeCursor({ createdAt: row.createdAt, id: row.id }),
  )
}

/**
 * One adjustment with its lines.
 *
 * Read-scoped to the caller's branch in the WHERE clause rather than fetched and
 * then compared: a refusal that happens after the row is in memory is a check that
 * can be forgotten on the next endpoint, and the id in the URL is client input.
 */
export async function getAdjustment(principal: Principal, id: string): Promise<AdjustmentDetail> {
  const header = await query<AdjustmentRow>(`${LIST_SELECT} WHERE a.id = $1 AND a.branch_id = $2`, [
    id,
    principal.branchId,
  ])
  const row = header.rows[0]
  if (!row) throw new ApiError('NOT_FOUND', 'That adjustment is not here. It may belong to another branch.')

  const lines = await query<{
    product_id: string
    product_name: string
    sku: string
    quantity_change: string
  }>(
    `SELECT al.product_id, p.name AS product_name, p.sku, al.quantity_change::text
       FROM stock_adjustment_lines al
       JOIN products p ON p.id = al.product_id
      WHERE al.adjustment_id = $1
      ORDER BY p.name, p.sku`,
    [id],
  )

  return {
    ...asSummary(row),
    backdateReason: row.backdate_reason,
    lines: lines.rows.map((line) => ({
      productId: line.product_id,
      productName: line.product_name,
      sku: line.sku,
      quantityChange: line.quantity_change,
    })),
  }
}

// ---------------------------------------------------------------------------
// Creating
// ---------------------------------------------------------------------------

/**
 * Writes the document, and posts it only when the caller may approve.
 *
 * Everything that can be checked is checked BEFORE the first INSERT: the date, the
 * permission to backdate it, every unit, and whether the branch actually holds what
 * a negative line wants to remove. A refusal at line 7 of 12 therefore leaves no
 * header, no reference and no movement — which matters because the reference is
 * unique and a burned number is visible on the paper.
 */
export async function createAdjustment(
  principal: Principal,
  input: AdjustmentCreateInput,
): Promise<AdjustmentDetail> {
  const today = localDay()
  const adjustedOn = input.adjustedOn ?? today

  if (adjustedOn > today) {
    throw new ApiError('VALIDATION_ERROR', 'An adjustment cannot be dated in the future.')
  }

  const backdated = adjustedOn !== today
  if (backdated) {
    if (!listAllows(principal.permissions, PERMISSION.inventoryBackdate)) {
      throw ApiError.forbidden(PERMISSION.inventoryBackdate, await rolesHolding(PERMISSION.inventoryBackdate))
    }
    if (!input.backdateReason || input.backdateReason.trim().length < 3) {
      throw new ApiError(
        'VALIDATION_ERROR',
        'Say why this adjustment is dated earlier than today.',
        { details: { field: 'backdateReason' } },
      )
    }
  }

  // A manager's adjustment is the whole document in one step; anyone else's waits
  // for one. Decided here, once, so the two paths cannot drift.
  const canApprove = listAllows(principal.permissions, PERMISSION.inventoryApprove)

  const adjustmentId = await withTransaction(async (client) => {
    const lines = await prepareLines(client, principal, input)

    const reference = await nextReference(client, 'ADJ', adjustedOn)

    const header = await client.query<{ id: string }>(
      `INSERT INTO stock_adjustments
           (branch_id, reference, reason, state, staff_id, approved_by,
            adjusted_on, backdated_by, backdate_reason)
       VALUES ($1, $2, $3, $4::adjustment_state, $5, $6, $7::date, $8, $9)
       RETURNING id`,
      [
        principal.branchId,
        reference,
        input.reason,
        canApprove ? 'approved' : 'pending',
        principal.staffId,
        canApprove ? principal.staffId : null,
        adjustedOn,
        backdated ? principal.staffId : null,
        backdated ? input.backdateReason!.trim() : null,
      ],
    )
    const adjustmentId = header.rows[0]!.id

    for (const line of lines) {
      await client.query(
        `INSERT INTO stock_adjustment_lines (adjustment_id, product_id, quantity_change)
         VALUES ($1, $2, $3::numeric)`,
        [adjustmentId, line.productId, line.quantity],
      )
    }

    if (canApprove) {
      await postLines(client, principal, adjustmentId, reference, lines)
    }

    await auditIn(client, {
      staffId: principal.staffId,
      action: canApprove ? 'inventory.adjustment_created_and_approved' : 'inventory.adjustment_raised',
      target: `stock_adjustment:${adjustmentId}`,
      metadata: {
        reference,
        adjustedOn,
        backdated,
        lines: lines.length,
        netBaseQuantity: sumBaseQuantities(lines.map((line) => line.quantity)),
        reason: input.reason,
      },
    })

    return adjustmentId
  })

  // Read after the commit, deliberately. `getAdjustment` runs on the pool, so calling
  // it inside the transaction would query a DIFFERENT connection and see none of the
  // rows just written — a 404 on the document the caller had just created.
  return getAdjustment(principal, adjustmentId)
}

type PreparedLine = { productId: string; quantity: string }

/**
 * Turns typed quantities into the base units the line table stores, and refuses the
 * document before anything is written if the branch cannot cover what it removes.
 *
 * The per-product pre-check is not the guard — `postStock`'s UPDATE is, and it is the
 * one that cannot race. This exists so the operator gets one sentence naming every
 * short product instead of a refusal on whichever line happened to be posted first.
 */
async function prepareLines(
  client: PoolClient,
  principal: Principal,
  input: AdjustmentCreateInput,
): Promise<PreparedLine[]> {
  const prepared: PreparedLine[] = []

  for (const line of input.lines) {
    const unit = await resolveUnit(client, line.productId, line.unitId)
    prepared.push({ productId: line.productId, quantity: toBaseQuantity(line.quantityChange, unit.fraction) })
  }

  const removals = new Map<string, string[]>()
  for (const line of prepared) {
    if (Number(line.quantity) >= 0) continue
    removals.set(line.productId, [...(removals.get(line.productId) ?? []), line.quantity])
  }
  if (removals.size === 0) return prepared

  const short = await client.query<{ product_id: string; name: string; on_hand: string }>(
    `SELECT p.id AS product_id, p.name, COALESCE(sl.on_hand, 0)::text AS on_hand
       FROM products p
       LEFT JOIN stock_levels sl ON sl.product_id = p.id AND sl.branch_id = $2
      WHERE p.id = ANY($1::uuid[])`,
    [[...removals.keys()], principal.branchId],
  )
  const available = new Map(short.rows.map((row) => [row.product_id, row]))

  const problems = [...removals].flatMap(([productId, quantities]) => {
    const wanted = Math.abs(Number(sumBaseQuantities(quantities)))
    const row = available.get(productId)
    if (wanted <= Number(row?.on_hand ?? 0)) return []
    return [`${row?.name ?? 'That product'}: ${row?.on_hand ?? '0'} on hand, ${wanted} asked for`]
  })

  if (problems.length) {
    throw new ApiError('INSUFFICIENT_STOCK', `Not enough stock to remove. ${problems.join('; ')}.`, {
      details: { problems },
    })
  }

  return prepared
}

/**
 * Posts every line under one reference, in the caller's transaction.
 *
 * Takes the STORED base quantities. Nothing here calls `toBaseQuantity`: approving a
 * pending document must post what was asked for at the time, not what today's
 * packaging would make of the typed figure.
 */
async function postLines(
  client: PoolClient,
  principal: Principal,
  adjustmentId: string,
  reference: string,
  lines: PreparedLine[],
): Promise<void> {
  const names = await client.query<{ id: string; name: string; sku: string }>(
    `SELECT id, name, sku FROM products WHERE id = ANY($1::uuid[])`,
    [[...new Set(lines.map((line) => line.productId))]],
  )
  const byId = new Map(names.rows.map((row) => [row.id, row]))

  for (const line of lines) {
    const product = byId.get(line.productId)
    await postStock(client, {
      productId: line.productId,
      branchId: principal.branchId,
      delta: line.quantity,
      type: 'adjustment',
      reference,
      // The note restates the movement in the ledger's own words, so the history is
      // readable without opening the document it points at.
      note: `${reference} · ${product?.sku ?? ''} ${Number(line.quantity) > 0 ? '+' : ''}${Number(line.quantity)}`,
      staffId: principal.staffId,
    })
  }

  // Marked posted only after every line went through. The transaction makes the two
  // facts inseparable: an adjustment is approved if and only if its stock moved.
  await client.query(
    `UPDATE stock_adjustments SET approved_by = $2 WHERE id = $1 AND approved_by IS NULL`,
    [adjustmentId, principal.staffId],
  )
}

// ---------------------------------------------------------------------------
// Deciding
// ---------------------------------------------------------------------------

/**
 * Approve or decline a pending adjustment.
 *
 * `SELECT … FOR UPDATE` on the header is what makes "only one approver posts" true:
 * without it two managers pressing approve at the same second both read `pending`,
 * both pass the state check, and the correction lands twice. The lock is on one row
 * and is held for the length of one transaction.
 */
export async function decideAdjustment(
  principal: Principal,
  id: string,
  decision: 'approve' | 'decline',
  reason?: string,
): Promise<AdjustmentDetail> {
  await withTransaction(async (client) => {
    const locked = await client.query<{
      id: string
      reference: string
      state: string
      branch_id: string
      reason: string | null
    }>(
      `SELECT id, reference, state, branch_id, reason
         FROM stock_adjustments
        WHERE id = $1 AND branch_id = $2
        FOR UPDATE`,
      [id, principal.branchId],
    )
    const header = locked.rows[0]
    if (!header) throw new ApiError('NOT_FOUND', 'That adjustment is not here. It may belong to another branch.')

    if (header.state !== 'pending') {
      throw new ApiError(
        'CONFLICT',
        `${header.reference} is already ${header.state}. Nothing was changed.`,
        { details: { state: header.state } },
      )
    }

    if (decision === 'decline') {
      await client.query(
        `UPDATE stock_adjustments
            SET state = 'declined', approved_by = $2,
                reason = COALESCE(reason, '') || CASE WHEN $3::text IS NULL THEN '' ELSE ' · declined: ' || $3::text END
          WHERE id = $1`,
        [id, principal.staffId, reason?.trim() || null],
      )
      await auditIn(client, {
        staffId: principal.staffId,
        action: 'inventory.adjustment_declined',
        target: `stock_adjustment:${id}`,
        metadata: { reference: header.reference, reason: reason ?? null },
      })
      return
    }

    const lines = await client.query<{ product_id: string; quantity_change: string }>(
      `SELECT product_id, quantity_change::text FROM stock_adjustment_lines WHERE adjustment_id = $1`,
      [id],
    )

    await postLines(
      client,
      principal,
      id,
      header.reference,
      lines.rows.map((line) => ({ productId: line.product_id, quantity: line.quantity_change })),
    )

    await client.query(
      `UPDATE stock_adjustments SET state = 'approved', approved_by = $2 WHERE id = $1`,
      [id, principal.staffId],
    )

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'inventory.adjustment_approved',
      target: `stock_adjustment:${id}`,
      metadata: { reference: header.reference, lines: lines.rowCount, reason: header.reason },
    })
  })

  return getAdjustment(principal, id)
}
