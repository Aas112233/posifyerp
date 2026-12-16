import 'server-only'

// Production orders: make N of this finished good, consuming these raw materials, at this wastage.
// Rules and the reasoning: docs/production-orders.md
//
// WHY THIS FILE IS ALLOWED TO MOVE STOCK AND THE BATCH REGISTER IS NOT
//   `production_in` has been a legal `movement_type` since 0001 and nothing ever wrote it, because putting
//   goods on a shelf without taking anything off is not production — it is free inventory. This document
//   carries both sides: the materials list. So the run is posted out of the shelf and into it inside one
//   transaction, in that order, and a shortage on any material kills the whole thing. That is also why the
//   two `production_*` values finally mean something.
//
// WHY THE GROSS QUANTITY IS READ BACK RATHER THAN COMPUTED HERE
//   `production_order_lines.gross_quantity` is a Postgres generated column:
//   `round(quantity * (1 + wastage_percent / 100), 3)`. The service selects it and posts it. Computing the
//   same figure in JavaScript would create a second arithmetic for one fact, and the two would disagree the
//   first time somebody rounds differently — which is a stock variance nobody can explain afterwards.
//
// WHY APPROVAL IS A SEPARATE CALL FROM A SEPARATE GRANT
//   Raising an order is a claim about what the shop intends to make. Posting it changes what the shop has.
//   `inventory.adjust` files the claim; `inventory.approve` makes it true, and the header row is locked
//   before its state is read so two managers cannot both post the same run.

import { z } from 'zod'

import { query, withTransaction } from '../db/pool'
import { auditIn } from '../audit'
import { ApiError } from '../http/errors'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import type { Principal } from '../security/session'
import { PERMISSION, listAllows } from '@/lib/permission-match'
import { rolesHolding } from '../security/rbac'
import type {
  ProductionDecisionInput,
  ProductionOrderCreateInput,
  ProductionOrderSearchQuery,
  ProductionOrderState,
} from '../contracts/production'
import { assertPeriodOpen } from './periods'
import { localDay, nextReference, postStock, resolveUnit, sumBaseQuantities, toBaseQuantity } from './stock'

export type ProductionOrderSummary = {
  id: string
  reference: string
  state: ProductionOrderState
  productId: string
  productName: string
  sku: string
  unitName: string | null
  /** The finished good's quantity, numeric(14,3) as text. */
  quantity: string
  producedOn: string
  raisedBy: string | null
  decidedBy: string | null
  lineCount: number
  backdated: boolean
}

export type ProductionOrderLine = {
  id: string
  productId: string
  productName: string
  sku: string
  unitName: string | null
  /** What the goods should absorb, in base units. */
  netQuantity: string
  wastagePercent: string
  /** What leaves the shelf: `net + wastage`, computed by the database. */
  grossQuantity: string
  /** This branch's shelf for the material right now, so the approver can see if the run is possible. */
  onHand: string
}

export type ProductionOrderDetail = ProductionOrderSummary & {
  note: string | null
  declineReason: string | null
  backdateReason: string | null
  lines: ProductionOrderLine[]
}

const ORDER_FIELDS = `
  SELECT o.id, o.reference, o.state::text AS state, o.product_id, o.quantity::text AS quantity,
         to_char(o.produced_on, 'YYYY-MM-DD') AS produced_on,
         p.name AS product_name, p.sku, u.name AS unit_name,
         maker.name AS raised_by, approver.name AS decided_by,
         (SELECT count(*)::int FROM production_order_lines l WHERE l.order_id = o.id) AS line_count,
         o.backdate_reason IS NOT NULL AS backdated,
         o.note, o.decline_reason, o.backdate_reason
    FROM production_orders o
    JOIN products p ON p.id = o.product_id
    LEFT JOIN units u ON u.id = p.unit_id
    LEFT JOIN staff maker ON maker.id = o.staff_id
    LEFT JOIN staff approver ON approver.id = o.approved_by`

type OrderSqlRow = {
  id: string
  reference: string
  state: ProductionOrderState
  product_id: string
  quantity: string
  produced_on: string
  product_name: string
  sku: string
  unit_name: string | null
  raised_by: string | null
  decided_by: string | null
  line_count: number
  backdated: boolean
}

function asSummary(row: OrderSqlRow): ProductionOrderSummary {
  return {
    id: row.id,
    reference: row.reference,
    state: row.state,
    productId: row.product_id,
    productName: row.product_name,
    sku: row.sku,
    unitName: row.unit_name,
    quantity: row.quantity,
    producedOn: row.produced_on,
    raisedBy: row.raised_by,
    decidedBy: row.decided_by,
    lineCount: row.line_count,
    backdated: row.backdated,
  }
}

const orderCursorSchema = z.object({ producedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u), id: z.uuid() })

/** This location's orders, newest first. The location is the session's, never a parameter. */
export async function listProductionOrders(
  principal: Principal,
  params: ProductionOrderSearchQuery,
): Promise<CursorPage<ProductionOrderSummary>> {
  const cursor = params.cursor ? orderCursorSchema.parse(decodeCursor(params.cursor, orderCursorSchema)) : null

  const rows = await query<OrderSqlRow>(
    `${ORDER_FIELDS}
      WHERE o.branch_id = $1
        AND ($2::text IS NULL OR o.reference ILIKE '%' || $2 || '%'
                           OR p.name ILIKE '%' || $2 || '%'
                           OR p.sku ILIKE '%' || $2 || '%')
        AND ($3::text IS NULL OR o.state::text = $3::text)
        AND ($4::date IS NULL OR (o.produced_on, o.id) < ($4::date, $5::uuid))
      ORDER BY o.produced_on DESC, o.id DESC
      LIMIT $6`,
    [
      principal.branchId,
      params.q ?? null,
      params.state ?? null,
      cursor?.producedOn ?? null,
      cursor?.id ?? null,
      params.limit + 1,
    ],
  )

  return toCursorPage(
    rows.rows.map(asSummary),
    params.limit,
    (row) => encodeCursor({ producedOn: row.producedOn, id: row.id }),
  )
}

export async function getProductionOrder(principal: Principal, id: string): Promise<ProductionOrderDetail> {
  const head = await query<OrderSqlRow & { note: string | null; decline_reason: string | null; backdate_reason: string | null }>(
    `${ORDER_FIELDS}
      WHERE o.id = $1 AND o.branch_id = $2`,
    [id, principal.branchId],
  )
  const row = head.rows[0]
  if (!row) throw new ApiError('NOT_FOUND', 'That production order is not on this location.')

  const lines = await query<{
    id: string
    product_id: string
    product_name: string
    sku: string
    unit_name: string | null
    net_quantity: string
    wastage_percent: string
    gross_quantity: string
    on_hand: string
  }>(
    `SELECT l.id, l.product_id, p.name AS product_name, p.sku, u.name AS unit_name,
            l.quantity::text AS net_quantity, l.wastage_percent::text, l.gross_quantity::text,
            COALESCE(sl.on_hand, 0)::text AS on_hand
       FROM production_order_lines l
       JOIN products p ON p.id = l.product_id
       LEFT JOIN units u ON u.id = p.unit_id
       LEFT JOIN stock_levels sl ON sl.product_id = l.product_id AND sl.branch_id = $2
      WHERE l.order_id = $1
      ORDER BY p.name, p.sku`,
    [id, principal.branchId],
  )

  return {
    ...asSummary(row),
    note: row.note,
    declineReason: row.decline_reason,
    backdateReason: row.backdate_reason,
    lines: lines.rows.map((line) => ({
      id: line.id,
      productId: line.product_id,
      productName: line.product_name,
      sku: line.sku,
      unitName: line.unit_name,
      netQuantity: line.net_quantity,
      wastagePercent: line.wastage_percent,
      grossQuantity: line.gross_quantity,
      onHand: line.on_hand,
    })),
  }
}

/**
 * Refuses a run dated in the future, and one dated in the past that the caller may not back-date.
 * Returns the reason to store, which is only ever set on a back-dated document.
 */
async function assertProductionDay(
  principal: Principal,
  producedOn: string,
  reason: string | undefined,
): Promise<{ backdated: boolean; reason: string | null }> {
  const today = localDay()
  if (producedOn > today) {
    throw new ApiError('VALIDATION_ERROR', 'A production order cannot be dated in the future — the run has not happened.')
  }
  if (producedOn === today) return { backdated: false, reason: null }

  if (!listAllows(principal.permissions, PERMISSION.inventoryBackdate)) {
    throw ApiError.forbidden(PERMISSION.inventoryBackdate, await rolesHolding(PERMISSION.inventoryBackdate))
  }
  const trimmed = reason?.trim()
  if (!trimmed || trimmed.length < 3) {
    throw new ApiError('VALIDATION_ERROR', 'Say why this run is dated earlier than today.', {
      details: { field: 'backdateReason' },
    })
  }
  return { backdated: true, reason: trimmed }
}

export async function createProductionOrder(
  principal: Principal,
  input: ProductionOrderCreateInput,
): Promise<ProductionOrderDetail> {
  const when = await assertProductionDay(principal, input.producedOn, input.backdateReason)

  const id = await withTransaction(async (client) => {
    await assertPeriodOpen(client, principal.branchId, input.producedOn)

    const goods = await client.query<{ name: string }>('SELECT name FROM products WHERE id = $1', [input.productId])
    if (!goods.rows[0]) throw new ApiError('VALIDATION_ERROR', 'The finished good on this order is not in the catalog.')

    // Base quantities, resolved through the same helper the transfers and adjustments use: a pack the
    // product is not stocked in is a refusal here rather than a 24× error on the shelf afterwards.
    const lines: { productId: string; quantity: string; wastagePercent: string }[] = []
    for (const line of input.lines) {
      const material = await client.query<{ name: string }>('SELECT name FROM products WHERE id = $1', [line.productId])
      if (!material.rows[0]) {
        throw new ApiError('VALIDATION_ERROR', 'One of the raw materials on this order is not in the catalog.')
      }
      const unit = await resolveUnit(client, line.productId, line.unitId ?? null)
      lines.push({
        productId: line.productId,
        quantity: toBaseQuantity(Number(line.quantity), unit.fraction),
        wastagePercent: line.wastagePercent ?? '0',
      })
    }

    const reference = await nextReference(client, 'PRD', input.producedOn)
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO production_orders
             (branch_id, reference, product_id, quantity, produced_on, note, state, staff_id,
              backdated_by, backdate_reason)
           VALUES ($1, $2, $3, $4::numeric, $5::date, NULLIF($6, ''), 'pending', $7, $8, $9)
       RETURNING id`,
      [
        principal.branchId,
        reference,
        input.productId,
        input.quantity,
        input.producedOn,
        input.note?.trim() ?? '',
        principal.staffId,
        when.backdated ? principal.staffId : null,
        when.reason,
      ],
    )
    const orderId = inserted.rows[0].id

    // One statement for all lines, so a 200-line order is not 200 round trips. `ON CONFLICT DO NOTHING`
    // pairs with the contract's duplicate check: the contract names the field, this makes the database
    // refuse the same thing anyway.
    // Four placeholders per line — product, quantity, wastage, and the order they belong to. Stepping by
    // anything else shifts every later row onto the previous row's values, and Postgres answers with a type
    // error about `order_id`.
    const values = lines.map((_, index) => `($${index * 4 + 1}, $${index * 4 + 2}, $${index * 4 + 3}::numeric, $${index * 4 + 4}::numeric)`).join(', ')
    const args = lines.flatMap((line) => [orderId, line.productId, line.quantity, line.wastagePercent])
    const written = await client.query(
      `INSERT INTO production_order_lines (order_id, product_id, quantity, wastage_percent)
            VALUES ${values}
       ON CONFLICT (order_id, product_id) DO NOTHING
       RETURNING id`,
      args,
    )
    if (written.rowCount !== lines.length) {
      throw new ApiError('CONFLICT', 'Two lines of this order name the same raw material. Combine them into one line.')
    }

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'production.order_created',
      target: `production_order:${orderId}`,
      metadata: { reference, productId: input.productId, quantity: input.quantity, lines: lines.length, producedOn: input.producedOn },
    })
    return orderId
  })

  return getProductionOrder(principal, id)
}

/**
 * Approve (post the run) or decline (refuse it). Stock moves here and nowhere else in this module.
 *
 * The header is locked before its state is read: two approvers in the same second would otherwise both see
 * `pending`, both post, and the shelf would lose the materials twice while gaining the goods twice.
 */
export async function decideProductionOrder(
  principal: Principal,
  id: string,
  decision: 'approve' | 'decline',
  reason?: string,
): Promise<ProductionOrderDetail> {
  await withTransaction(async (client) => {
    const locked = await client.query<{
      reference: string
      state: string
      product_id: string
      quantity: string
      produced_on: string
    }>(
      `SELECT reference, state::text, product_id, quantity::text, to_char(produced_on, 'YYYY-MM-DD') AS produced_on
         FROM production_orders
        WHERE id = $1 AND branch_id = $2
        FOR UPDATE`,
      [id, principal.branchId],
    )
    const order = locked.rows[0]
    if (!order) throw new ApiError('NOT_FOUND', 'That production order is not on this location.')
    if (order.state !== 'pending') {
      throw new ApiError('CONFLICT', `${order.reference} is already ${order.state}. Nothing was changed.`, {
        details: { state: order.state },
      })
    }

    if (decision === 'decline') {
      const trimmed = reason?.trim()
      if (!trimmed || trimmed.length < 3) {
        throw new ApiError('VALIDATION_ERROR', 'Say why this run is refused. A declined order with no reason teaches nobody.', {
          details: { field: 'reason' },
        })
      }
      await client.query(
        `UPDATE production_orders
            SET state = 'declined', approved_by = $2, decline_reason = $3
          WHERE id = $1`,
        [id, principal.staffId, trimmed],
      )
      await auditIn(client, {
        staffId: principal.staffId,
        action: 'production.order_declined',
        target: `production_order:${id}`,
        metadata: { reference: order.reference, reason: trimmed },
      })
      return
    }

    // The period is checked again here, not only on create: an order can sit in the queue for a month, and
    // the month it belongs to may have closed since. Posting into a closed period is the one thing the
    // queue must not be able to do.
    await assertPeriodOpen(client, principal.branchId, order.produced_on)

    const materials = await client.query<{ product_id: string; gross_quantity: string; sku: string; name: string }>(
      `SELECT l.product_id, l.gross_quantity::text, p.sku, p.name
         FROM production_order_lines l
         JOIN products p ON p.id = l.product_id
        WHERE l.order_id = $1
        ORDER BY p.name`,
      [id],
    )

    // Consumed first, produced second: if a material is short, `postStock` refuses with its name and the
    // finished goods never appear. The reverse order would leave the shelf holding goods made from
    // ingredients that were not there.
    for (const material of materials.rows) {
      await postStock(client, {
        productId: material.product_id,
        branchId: principal.branchId,
        delta: `-${material.gross_quantity}`,
        type: 'production_out',
        reference: order.reference,
        note: `${order.reference} · ${material.sku} −${Number(material.gross_quantity)}`,
        staffId: principal.staffId,
      })
    }

    const output = await client.query<{ sku: string }>('SELECT sku FROM products WHERE id = $1', [order.product_id])
    await postStock(client, {
      productId: order.product_id,
      branchId: principal.branchId,
      delta: order.quantity,
      type: 'production_in',
      reference: order.reference,
      note: `${order.reference} · ${output.rows[0]?.sku ?? ''} +${Number(order.quantity)}`,
      staffId: principal.staffId,
    })

    await client.query(`UPDATE production_orders SET state = 'approved', approved_by = $2 WHERE id = $1`, [
      id,
      principal.staffId,
    ])
    await auditIn(client, {
      staffId: principal.staffId,
      action: 'production.order_approved',
      target: `production_order:${id}`,
      metadata: {
        reference: order.reference,
        materials: materials.rowCount,
        produced: order.quantity,
        // What the run actually consumed, in the ledger's own units — the figure a shop costing a recipe
        // will want, stated here so it does not have to be recomputed from the movement rows.
        consumed: sumBaseQuantities(materials.rows.map((row) => row.gross_quantity)),
      },
    })
  })

  return getProductionOrder(principal, id)
}
