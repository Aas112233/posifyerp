import 'server-only'

import { z } from 'zod'
import type { PoolClient } from 'pg'
import { query, withTransaction } from '../db/pool'
import { auditIn } from '../audit'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import { ApiError } from '../http/errors'
import type { Principal } from '../security/session'
import type { CountCreateInput, CountLineInput, CountSearchQuery, OpeningInput } from '../contracts/counts'
import { localDay, nextReference, postStock, resolveUnit, toBaseQuantity } from './stock'

/**
 * Stock counts and opening entries.
 *
 * WHY THE SHEET LOCKS WHILE IT IS BEING WRITTEN
 *   `FOR UPDATE` on the header serialises line entry against approval. Without it, a
 *   count typed at 17:59:59 could slip into a sheet being approved at 17:59:59 and the
 *   approval would post a variance computed from a line the approver never saw. The
 *   sheet is one document; the database treats it as one.
 *
 * WHY VARIANCE LIVES IN THE UPDATE, NOT IN JAVASCRIPT
 *   `variance = counted − expected` is stated once, in SQL, beside the value it
 *   describes. A client could send a variance; this service derives it. (The database
 *   CHECK from 0013 is the backstop, not the mechanism.)
 *
 * WHY APPROVAL CAN STILL BE REFUSED BY THE SHELF
 *   The sheet froze `expected` when the count started. If the branch has traded since —
 *   sales, deliveries — `on_hand + variance` may go below zero. `postStock` refuses, the
 *   whole approval unwinds, and the sheet goes back to being counted. A variance that is
 *   arithmetically impossible against a moving shelf has to be re-counted, not forced.
 */

const uuid = z.string().uuid()

const countCursorSchema = z.object({ startedAt: z.string().min(10), id: uuid })

export type StockCountSummary = {
  id: string
  reference: string
  state: 'in_progress' | 'pending_approval' | 'approved'
  notes: string | null
  startedAt: string
  startedByName: string | null
  approvedAt: string | null
  approvedByName: string | null
  lineCount: number
  countedCount: number
  varianceCount: number
}

export type CountLine = {
  productId: string
  sku: string
  name: string
  /** The product's base unit: expected, counted and variance are all counts of it. */
  baseUnitName: string | null
  expected: string
  counted: string | null
  variance: string | null
  countedAt: string | null
}

export type StockCountDetail = StockCountSummary & { lines: CountLine[]; uncounted: number }

type CountRow = {
  id: string
  reference: string
  state: StockCountSummary['state']
  notes: string | null
  started_at: Date
  started_by_name: string | null
  approved_at: Date | null
  approved_by_name: string | null
  line_count: string
  counted_count: string
  variance_count: string
}

const asSummary = (row: CountRow): StockCountSummary => ({
  id: row.id,
  reference: row.reference,
  state: row.state,
  notes: row.notes,
  startedAt: row.started_at.toISOString(),
  startedByName: row.started_by_name,
  approvedAt: row.approved_at ? row.approved_at.toISOString() : null,
  approvedByName: row.approved_by_name,
  lineCount: Number(row.line_count),
  countedCount: Number(row.counted_count),
  varianceCount: Number(row.variance_count),
})

const COUNT_SELECT = `
  SELECT sc.id, sc.reference, sc.state, sc.notes, sc.started_at,
         starter.name AS started_by_name,
         sc.approved_at, approver.name AS approved_by_name,
         (SELECT count(*) FROM stock_count_lines l WHERE l.count_id = sc.id) AS line_count,
         (SELECT count(*) FROM stock_count_lines l WHERE l.count_id = sc.id AND l.counted_qty IS NOT NULL) AS counted_count,
         (SELECT count(*) FROM stock_count_lines l WHERE l.count_id = sc.id AND l.variance IS NOT NULL AND l.variance <> 0) AS variance_count
    FROM stock_counts sc
    LEFT JOIN staff starter ON starter.id = sc.started_by
    LEFT JOIN staff approver ON approver.id = sc.approved_by`

export async function listCounts(principal: Principal, params: CountSearchQuery): Promise<CursorPage<StockCountSummary>> {
  const cursor = params.cursor ? countCursorSchema.parse(decodeCursor(params.cursor, countCursorSchema)) : null
  const rows = await query<CountRow>(
    `${COUNT_SELECT}
      WHERE sc.branch_id = $1
        AND ($2::count_state IS NULL OR sc.state = $2::count_state)
        AND ($3::timestamptz IS NULL OR (sc.started_at, sc.id) < ($3::timestamptz, $4::uuid))
      ORDER BY sc.started_at DESC, sc.id DESC
      LIMIT $5`,
    [principal.branchId, params.state ?? null, cursor?.startedAt ?? null, cursor?.id ?? null, params.limit + 1],
  )
  return toCursorPage(rows.rows.map(asSummary), params.limit, (row) =>
    encodeCursor({ startedAt: row.startedAt, id: row.id }),
  )
}

export async function getCount(principal: Principal, id: string): Promise<StockCountDetail> {
  const header = await query<CountRow>(`${COUNT_SELECT} WHERE sc.id = $1 AND sc.branch_id = $2`, [id, principal.branchId])
  const row = header.rows[0]
  if (!row) throw new ApiError('NOT_FOUND', 'That count sheet is not at your branch.')

  const lines = await query<{
    product_id: string
    sku: string
    name: string
    base_unit_name: string | null
    expected_qty: string
    counted_qty: string | null
    variance: string | null
    counted_at: Date | null
  }>(
    `SELECT l.product_id, p.sku, p.name, u.name AS base_unit_name,
            l.expected_qty::text, l.counted_qty::text, l.variance::text, l.counted_at
       FROM stock_count_lines l
       JOIN products p ON p.id = l.product_id
       LEFT JOIN units u ON u.id = p.unit_id
      WHERE l.count_id = $1
      ORDER BY p.name, p.sku`,
    [id],
  )

  const mapped: CountLine[] = lines.rows.map((line) => ({
    productId: line.product_id,
    sku: line.sku,
    name: line.name,
    baseUnitName: line.base_unit_name,
    expected: line.expected_qty,
    counted: line.counted_qty,
    variance: line.variance,
    countedAt: line.counted_at ? line.counted_at.toISOString() : null,
  }))

  return {
    ...asSummary(row),
    lines: mapped,
    uncounted: mapped.filter((line) => line.counted === null).length,
  }
}

/**
 * Open a sheet: freeze what the book says, for the branch in the session.
 *
 * The snapshot is one `INSERT … SELECT` over ACTIVE products (optionally restricted to
 * categories — a shop counts one section at a time). An empty sheet is refused rather
 * than filed: a count of nothing that later approves into a re-count of everything is
 * how a category filter silently becomes a chain-wide restock.
 */
export async function startCount(principal: Principal, input: CountCreateInput): Promise<StockCountDetail> {
  const id = await withTransaction(async (client) => {
    const reference = await nextReference(client, 'CNT')
    const header = await client.query<{ id: string }>(
      `INSERT INTO stock_counts (branch_id, reference, state, started_by, notes)
       VALUES ($1, $2, 'in_progress', $3, $4)
       RETURNING id`,
      [principal.branchId, reference, principal.staffId, input.notes?.trim() || null],
    )
    const countId = header.rows[0].id

    const lines = await client.query(
      `INSERT INTO stock_count_lines (count_id, product_id, expected_qty)
       SELECT $1, p.id, COALESCE(sl.on_hand, 0)
         FROM products p
         LEFT JOIN stock_levels sl ON sl.product_id = p.id AND sl.branch_id = $2
        WHERE p.status = 'active'
          AND ($3::uuid[] IS NULL OR p.category_id = ANY($3::uuid[]))`,
      [countId, principal.branchId, input.categoryIds?.length ? input.categoryIds : null],
    )
    if (!lines.rowCount) {
      throw new ApiError('VALIDATION_ERROR', 'Nothing matched that scope — the sheet would count no products at all.')
    }

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'inventory.count_started',
      target: `stock_count:${countId}`,
      metadata: { reference, lines: lines.rowCount, categories: input.categoryIds?.length ?? 0 },
    })
    return countId
  })
  return getCount(principal, id)
}

/**
 * One counted product. The sheet must be open, the product must be ON the sheet, and the
 * count converts through the product's own unit — never through one the caller asserts.
 */
export async function recordCountLine(principal: Principal, countId: string, input: CountLineInput): Promise<CountLine> {
  return withTransaction(async (client) => {
    await lockOpenSheet(client, principal, countId)

    const unit = await resolveUnit(client, input.productId, input.unitId)
    const countedBase = toBaseQuantity(input.counted, unit.fraction)

    const updated = await client.query<{
      product_id: string
      sku: string
      name: string
      base_unit_name: string | null
      expected_qty: string
      counted_qty: string
      variance: string
      counted_at: Date
    }>(
      `UPDATE stock_count_lines
          SET counted_qty = $3::numeric,
              variance = expected_qty * -1 + $3::numeric,
              counted_at = now()
        WHERE count_id = $1 AND product_id = $2
        RETURNING product_id, counted_qty::text, variance::text, counted_at`,
      [countId, input.productId, countedBase],
    )
    const line = updated.rows[0]
    if (!line) throw new ApiError('NOT_FOUND', 'That product is not on this count sheet. Start a count that covers it.')

    const info = await client.query<{ sku: string; name: string; base_unit_name: string | null; expected_qty: string }>(
      `SELECT p.sku, p.name, u.name AS base_unit_name, l.expected_qty::text
         FROM stock_count_lines l
         JOIN products p ON p.id = l.product_id
         LEFT JOIN units u ON u.id = p.unit_id
        WHERE l.count_id = $1 AND l.product_id = $2`,
      [countId, input.productId],
    )
    const row = info.rows[0]
    return {
      productId: line.product_id,
      sku: row.sku,
      name: row.name,
      baseUnitName: row.base_unit_name,
      expected: row.expected_qty,
      counted: line.counted_qty,
      variance: line.variance,
      countedAt: line.counted_at.toISOString(),
    }
  })
}

/** Hand the sheet to the approver. At least one line must have been counted. */
export async function submitCount(principal: Principal, countId: string): Promise<StockCountSummary> {
  return withTransaction(async (client) => {
    const moved = await client.query<{ id: string }>(
      `UPDATE stock_counts
          SET state = 'pending_approval'
        WHERE id = $1 AND branch_id = $2 AND state = 'in_progress'
          AND EXISTS (SELECT 1 FROM stock_count_lines l WHERE l.count_id = stock_counts.id AND l.counted_qty IS NOT NULL)
        RETURNING id`,
      [countId, principal.branchId],
    )
    if (!moved.rowCount) {
      const current = await client.query<{ state: string; counted: string }>(
        `SELECT sc.state,
                (SELECT count(*) FROM stock_count_lines l WHERE l.count_id = sc.id AND l.counted_qty IS NOT NULL)::text AS counted
           FROM stock_counts sc WHERE sc.id = $1 AND sc.branch_id = $2`,
        [countId, principal.branchId],
      )
      const row = current.rows[0]
      if (!row) throw new ApiError('NOT_FOUND', 'That count sheet is not at your branch.')
      if (row.state !== 'in_progress') throw new ApiError('CONFLICT', `That sheet is already ${row.state.replace('_', ' ')}.`)
      throw new ApiError('VALIDATION_ERROR', 'Nothing has been counted yet — a sheet of uncounted lines is not a count.')
    }
    await auditIn(client, {
      staffId: principal.staffId,
      action: 'inventory.count_submitted',
      target: `stock_count:${countId}`,
    })
    const summary = await client.query<CountRow>(`${COUNT_SELECT} WHERE sc.id = $1`, [countId])
    return asSummary(summary.rows[0])
  })
}

/**
 * Approve the sheet: post every non-zero variance to the shelf as its own movement.
 *
 * One guarded UPDATE takes the sheet out of circulation BEFORE any stock moves — two
 * approvers clicking at once means one of them posts nothing, because the loser's UPDATE
 * matches no row (same shape as the void race on sales). Every posting runs inside the
 * same transaction: an approval that applied half a sheet would leave the shelf
 * reconciling to neither the old count nor the new one.
 */
export async function approveCount(principal: Principal, countId: string): Promise<StockCountDetail> {
  return withTransaction(async (client) => {
    const taken = await client.query<{ reference: string }>(
      `UPDATE stock_counts
          SET state = 'approved', approved_by = $3, approved_at = now()
        WHERE id = $1 AND branch_id = $2 AND state = 'pending_approval'
        RETURNING reference`,
      [countId, principal.branchId, principal.staffId],
    )
    const sheet = taken.rows[0]
    if (!sheet) {
      const current = await client.query<{ state: string }>('SELECT state FROM stock_counts WHERE id = $1 AND branch_id = $2', [
        countId,
        principal.branchId,
      ])
      if (!current.rows[0]) throw new ApiError('NOT_FOUND', 'That count sheet is not at your branch.')
      throw new ApiError('CONFLICT', `Only a sheet handed in for approval can be approved; this one is ${current.rows[0].state.replace('_', ' ')}.`)
    }

    const lines = await client.query<{ product_id: string; variance: string; name: string }>(
      `SELECT l.product_id, l.variance::text, p.name
         FROM stock_count_lines l
         JOIN products p ON p.id = l.product_id
        WHERE l.count_id = $1 AND l.variance IS NOT NULL AND l.variance <> 0
        ORDER BY p.name`,
      [countId],
    )

    let posted = 0
    for (const line of lines.rows) {
      await postStock(client, {
        productId: line.product_id,
        branchId: principal.branchId,
        delta: line.variance,
        type: 'count',
        reference: sheet.reference,
        note: `Count variance from sheet ${sheet.reference}`,
        staffId: principal.staffId,
      })
      posted += 1
    }

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'inventory.count_approved',
      target: `stock_count:${countId}`,
      metadata: { reference: sheet.reference, linesPosted: posted },
    })

    return getCount(principal, countId)
  })
}

// ---------------------------------------------------------------------------
// Opening stock
// ---------------------------------------------------------------------------

/**
 * The first stock a branch ever records for a product.
 *
 * The mock posted none of this to the ledger — a product could gain units that no
 * movement explains. Here the opening IS a movement row (`type: 'opening'`, 0013) with
 * the actor on it, and the write refuses where a stock row already exists: once a shelf
 * is trading, a quantity change is an adjustment, and adjustments have a reason column
 * and an approver precisely because "we found 40 extra" deserves that paper.
 */
export async function setOpeningStock(principal: Principal, input: OpeningInput): Promise<{ productId: string; onHand: string; reference: string }> {
  return withTransaction(async (client) => {
    const existing = await client.query<{ on_hand: string }>(
      `SELECT on_hand::text FROM stock_levels WHERE product_id = $1 AND branch_id = $2`,
      [input.productId, principal.branchId],
    )
    if (existing.rows[0]) {
      throw new ApiError(
        'CONFLICT',
        'This branch already has a stock record for that product. Correct it with an adjustment — an opening is only for the first entry.',
      )
    }

    const unit = await resolveUnit(client, input.productId, input.unitId)
    const base = toBaseQuantity(input.quantity, unit.fraction)
    const reference = await nextReference(client, 'OPN', localDay())

    const onHand = await postStock(client, {
      productId: input.productId,
      branchId: principal.branchId,
      delta: base,
      type: 'opening',
      reference,
      note: `Opening stock${unit.unitName ? ` (${input.quantity} ${unit.unitName})` : ''}`,
      staffId: principal.staffId,
    })

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'inventory.opening_set',
      target: `stock_level:${input.productId}@${principal.branchId}`,
      metadata: { reference, base, unit: unit.unitName },
    })

    return { productId: input.productId, onHand, reference }
  })
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

async function lockOpenSheet(client: PoolClient, principal: Principal, countId: string): Promise<void> {
  const sheet = await client.query<{ state: string }>(
    `SELECT state FROM stock_counts WHERE id = $1 AND branch_id = $2 FOR UPDATE`,
    [countId, principal.branchId],
  )
  const row = sheet.rows[0]
  if (!row) throw new ApiError('NOT_FOUND', 'That count sheet is not at your branch.')
  if (row.state !== 'in_progress') {
    throw new ApiError('CONFLICT', `Counts are only editable while the sheet is open; this one is ${row.state.replace('_', ' ')}.`)
  }
}
