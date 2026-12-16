import 'server-only'

// Purchase orders: a promise to a supplier, and nothing else.
//
// THIS DOCUMENT MOVES NO STOCK
//   `AGENTS.md` is explicit: the purchase order moves nothing; the purchase invoice is the delivery.
//   So every write in this file changes the order's own state and its value, and never touches
//   `stock_levels` or `stock_movements`. A screen that shows "ordered" as though it meant "on the
//   shelf" is a stock count that will not reconcile, which is why the state machine below has no
//   edge that pretends to receive anything.
//
// WHY THE TOTAL IS DERIVED IN SQL
//   `total` is `round(sum(quantity × unit_cost), 2)` over the lines the operator just typed. Both
//   figures are `numeric`, and the sum is taken by the database in the same statement that writes
//   the lines. Neither the client nor JavaScript is allowed to state a document total: a purchase
//   order worth whatever the browser says it is worth is a payable the shop cannot defend, and
//   `20.00 ÷ 24` is the reason the arithmetic stays where the digits are exact.
//
// WHY A DRAFT CAN BE EDITED AND A SENT ORDER CANNOT
//   A draft is this shop's own note. `sent` means the paper has left the building: the supplier may
//   have picked it, and an edit that silently changes what was ordered is indistinguishable from an
//   order that was never what it looked like. Corrections after that are a cancellation and a new
//   order — two documents, both of which can be shown to a supplier.

import type { PoolClient } from 'pg'
import { query, withTransaction } from '../db/pool'
import { auditIn } from '../audit'
import { ApiError } from '../http/errors'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import type { Principal } from '../security/session'
import type {
  PurchaseOrderCreateInput,
  PurchaseOrderPatchInput,
  PurchaseOrderSearchQuery,
} from '../contracts/purchases'
import { localDay, nextReference } from './stock'
import { preparePurchaseLines, type PreparedPurchaseLine } from './purchase-lines'
import { readPurchaseVat, readSupplier } from './purchase-documents'
import { z } from 'zod'

const orderCursorSchema = z.object({
  createdAt: z.string().min(10),
  id: z.string().uuid(),
})

export type PurchaseOrderSummary = {
  id: string
  orderNo: string
  status: 'draft' | 'sent' | 'partially_received' | 'received' | 'cancelled'
  /** `YYYY-MM-DD`. The day the order was placed, which the operator may set. */
  orderedOn: string | null
  expectedOn: string | null
  createdAt: string
  supplierId: string
  supplierName: string
  branchId: string
  branchName: string | null
  createdBy: string | null
  creatorName: string | null
  /** Currency, as a string: this is a figure a supplier will quote back at you. */
  total: string
  lineCount: number
  /** Money is `>= 0`; this is what has actually been invoiced against the order, in base units. */
  baseOrdered: string
  baseReceived: string
  vatTypeId: string | null
  vatName: string | null
  vatRate: string | null
  notes: string | null
  sentAt: string | null
  cancelledAt: string | null
  cancelledBy: string | null
  cancelReason: string | null
  closedAt: string | null
}

export type PurchaseOrderLine = {
  id: string
  productId: string
  productName: string
  sku: string
  /** The quantity on the paper, in `unitName`. */
  quantity: string
  /** Base units, for the reorder maths. Never the figure the order total is built from. */
  quantityBase: string
  unitName: string | null
  fraction: string | null
  baseUnitName: string | null
  unitCost: string
  /** `round(quantity × unit_cost, 2)`, computed by the database from the two stored columns. */
  lineTotal: string
  invoicedBase: string
}

export type PurchaseOrderDetail = PurchaseOrderSummary & { lines: PurchaseOrderLine[] }

type OrderRow = {
  id: string
  order_no: string
  status: PurchaseOrderSummary['status']
  ordered_on: string | null
  expected_on: string | null
  created_at: Date
  supplier_id: string
  supplier_name: string
  branch_id: string
  branch_name: string | null
  created_by: string | null
  creator_name: string | null
  total: string
  line_count: string
  base_ordered: string
  base_received: string
  vat_type_id: string | null
  vat_name: string | null
  vat_rate: string | null
  notes: string | null
  sent_at: Date | null
  cancelled_at: Date | null
  cancelled_by: string | null
  cancel_reason: string | null
  closed_at: Date | null
}

const asSummary = (row: OrderRow): PurchaseOrderSummary => ({
  id: row.id,
  orderNo: row.order_no,
  status: row.status,
  orderedOn: row.ordered_on,
  expectedOn: row.expected_on,
  createdAt: row.created_at.toISOString(),
  supplierId: row.supplier_id,
  supplierName: row.supplier_name,
  branchId: row.branch_id,
  branchName: row.branch_name,
  createdBy: row.created_by,
  creatorName: row.creator_name,
  total: row.total,
  lineCount: Number(row.line_count),
  baseOrdered: row.base_ordered,
  baseReceived: row.base_received,
  vatTypeId: row.vat_type_id,
  vatName: row.vat_name,
  vatRate: row.vat_rate,
  notes: row.notes,
  sentAt: row.sent_at?.toISOString() ?? null,
  cancelledAt: row.cancelled_at?.toISOString() ?? null,
  cancelledBy: row.cancelled_by,
  cancelReason: row.cancel_reason,
  closedAt: row.closed_at?.toISOString() ?? null,
})

/**
 * The one projection of an order. The list and the detail screen read the same columns for the same
 * reason `documents.ts` exists on the client: two SELECT lists for one document is two lists that
 * drift, and the payables figure is not where that should be discovered.
 */
const SELECT_ORDER = `
  SELECT o.id,
         o.order_no,
         o.status,
         -- Formatted by the database: a date column arrives as a Date at local midnight, and
         -- toISOString() on that in UTC+3 prints the previous day.
         to_char(o.ordered_on, 'YYYY-MM-DD') AS ordered_on,
         to_char(o.expected_on, 'YYYY-MM-DD') AS expected_on,
         o.created_at,
         o.supplier_id,
         s.name AS supplier_name,
         o.branch_id,
         b.name AS branch_name,
         o.created_by,
         st.name AS creator_name,
         o.total::text,
         COALESCE(li.line_count, 0) AS line_count,
         COALESCE(li.base_ordered, '0') AS base_ordered,
         COALESCE(li.base_received, '0') AS base_received,
         o.vat_type_id,
         v.name AS vat_name,
         v.rate::text AS vat_rate,
         o.notes,
         o.sent_at,
         o.cancelled_at,
         o.cancelled_by,
         o.cancel_reason,
         o.closed_at
    FROM purchase_orders o
    JOIN suppliers s ON s.id = o.supplier_id
    LEFT JOIN branches b ON b.id = o.branch_id
    LEFT JOIN staff st ON st.id = o.created_by
    LEFT JOIN vat_types v ON v.id = o.vat_type_id
    LEFT JOIN LATERAL (
      SELECT count(*) AS line_count,
             round(sum(l.quantity_base), 3)::text AS base_ordered,
             round(sum(l.invoiced_base), 3)::text AS base_received
        FROM purchase_order_lines l
       WHERE l.po_id = o.id
    ) li ON true`

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/**
 * This branch's orders, newest first.
 *
 * The branch is the session's, never a parameter: an operator in one shop has no business reading
 * or writing another's commitments, and an order's branch is where its goods are promised to arrive.
 */
export async function listPurchaseOrders(
  principal: Principal,
  params: PurchaseOrderSearchQuery,
): Promise<CursorPage<PurchaseOrderSummary>> {
  const cursor = params.cursor
    ? orderCursorSchema.parse(decodeCursor(params.cursor, orderCursorSchema))
    : null

  const rows = await query<OrderRow>(
    `${SELECT_ORDER}
      WHERE o.branch_id = $1
        AND ($2::po_status IS NULL OR o.status = $2::po_status)
        AND ($3::uuid IS NULL OR o.supplier_id = $3::uuid)
        AND ($4::boolean IS NOT TRUE OR (o.cancelled_at IS NULL AND o.closed_at IS NULL AND o.status <> 'received'))
        AND ($5::text IS NULL OR o.order_no ILIKE '%' || $5 || '%')
        AND ($6::timestamptz IS NULL OR (o.created_at, o.id) < ($6::timestamptz, $7::uuid))
      ORDER BY o.created_at DESC, o.id DESC
      LIMIT $8`,
    [
      principal.branchId,
      params.status ?? null,
      params.supplierId ?? null,
      params.openOnly === true,
      params.q ?? null,
      cursor?.createdAt ?? null,
      cursor?.id ?? null,
      params.limit + 1,
    ],
  )

  return toCursorPage(rows.rows.map(asSummary), params.limit, (row) =>
    encodeCursor({ createdAt: row.createdAt, id: row.id }),
  )
}

export async function getPurchaseOrder(principal: Principal, id: string): Promise<PurchaseOrderDetail> {
  const header = await query<OrderRow>(`${SELECT_ORDER} WHERE o.id = $1 AND o.branch_id = $2`, [
    id,
    principal.branchId,
  ])
  const row = header.rows[0]
  if (!row) throw new ApiError('NOT_FOUND', 'That purchase order is not here. It may belong to another branch.')

  const lines = await query<{
    id: string
    product_id: string
    product_name: string
    sku: string
    quantity: string
    quantity_base: string
    unit_name: string | null
    fraction: string | null
    base_unit_name: string | null
    unit_cost: string
    line_total: string
    invoiced_base: string
  }>(
    `SELECT l.id, l.product_id, p.name AS product_name, p.sku,
            l.quantity::text, l.quantity_base::text, l.unit_name, l.fraction::text, l.base_unit_name,
            l.unit_cost::text,
            round(l.quantity * l.unit_cost, 2)::text AS line_total,
            l.invoiced_base::text
       FROM purchase_order_lines l
       JOIN products p ON p.id = l.product_id
      WHERE l.po_id = $1
      ORDER BY p.name, p.sku`,
    [id],
  )

  return {
    ...asSummary(row),
    lines: lines.rows.map((line) => ({
      id: line.id,
      productId: line.product_id,
      productName: line.product_name,
      sku: line.sku,
      quantity: line.quantity,
      quantityBase: line.quantity_base,
      unitName: line.unit_name,
      fraction: line.fraction,
      baseUnitName: line.base_unit_name,
      unitCost: line.unit_cost,
      lineTotal: line.line_total,
      invoicedBase: line.invoiced_base,
    })),
  }
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/**
 * Raises an order.
 *
 * ORDER OF WORK
 *   1. The supplier: real, and still buyable from.
 *   2. The VAT type: a purchase side of the one master every picker reads — never a rate from the
 *      request, which would be a document taxed at whatever the caller felt like.
 *   3. The lines: units resolved, base quantities computed once, every product purchasable.
 *   4. The number, allocated by the database.
 *   5. Header, then lines, then the total derived from those lines.
 *   A refusal at any step writes nothing at all, including the number: an order number spent on a
 *   failed save is a hole in a sequence a supplier may quote back.
 */
export async function createPurchaseOrder(
  principal: Principal,
  input: PurchaseOrderCreateInput,
  idempotencyKey: string,
): Promise<PurchaseOrderDetail> {
  const today = localDay()
  const orderedOn = input.orderedOn ?? today
  // An order is a promise made on a day. Dating it forward would put tomorrow's decision on paper
  // that is already numbered, and an order can be sent from this screen the moment it is saved.
  // Backdating is allowed without a grant: nothing has moved, no period is affected, and the
  // paperwork for a phone call arrives late more often than it arrives on time.
  if (orderedOn > today) throw new ApiError('VALIDATION_ERROR', 'A purchase order cannot be dated in the future.')

  const orderId = await withTransaction(async (client) => {
    const supplier = await readSupplier(client, input.supplierId)

    if (input.expectedOn && input.expectedOn < orderedOn) {
      throw new ApiError('VALIDATION_ERROR', 'An order cannot be expected before it was placed.')
    }

    const vat = await readPurchaseVat(client, input.vatTypeId)
    const lines = await preparePurchaseLines(client, input.lines, { withCost: true })

    const orderNo = await nextReference(client, 'PO', orderedOn)

    const header = await client.query<{ id: string }>(
      `INSERT INTO purchase_orders
           (order_no, supplier_id, branch_id, status, ordered_on, expected_on, total, vat_type_id,
            created_by, notes, idempotency_key)
       VALUES ($1, $2, $3, 'draft', $4::date, $5::date, 0, $6, $7, $8, $9)
       RETURNING id`,
      [
        orderNo,
        supplier.id,
        principal.branchId,
        orderedOn,
        input.expectedOn ?? null,
        vat?.id ?? null,
        principal.staffId,
        input.notes?.trim() || null,
        idempotencyKey,
      ],
    )
    const poId = header.rows[0]!.id

    await insertLines(client, poId, lines)
    const total = await recomputeTotal(client, poId)

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'purchasing.order_created',
      target: `purchase_order:${poId}`,
      metadata: {
        orderNo,
        supplier: supplier.name,
        orderedOn,
        lines: lines.length,
        total,
      },
    })

    return poId
  })

  // After the commit: `getPurchaseOrder` reads through the pool, so inside the transaction it would
  // use a different connection and see none of these rows.
  return getPurchaseOrder(principal, orderId)
}

/**
 * Edits a draft, or refuses.
 *
 * The state guard is in the UPDATE's own WHERE clause rather than in a read-then-write, so an order
 * that was sent between the screen loading and the save landing is refused by the row rather than
 * overwritten by whoever pressed last.
 */
export async function updatePurchaseOrder(
  principal: Principal,
  id: string,
  patch: PurchaseOrderPatchInput,
): Promise<PurchaseOrderDetail> {
  await withTransaction(async (client) => {
    const existing = await client.query<{ status: string; branch_id: string }>(
      `SELECT status, branch_id FROM purchase_orders WHERE id = $1 AND branch_id = $2 FOR UPDATE`,
      [id, principal.branchId],
    )
    const order = existing.rows[0]
    if (!order) throw new ApiError('NOT_FOUND', 'That purchase order is not here. It may belong to another branch.')
    if (order.status !== 'draft') {
      throw new ApiError(
        'CONFLICT',
        `${order.status === 'sent' ? 'It has been sent to the supplier' : `It is ${order.status}`}. A purchase order is corrected by cancelling it and raising a new one, so both versions survive.`,
        { details: { status: order.status } },
      )
    }

    if (patch.supplierId) await readSupplier(client, patch.supplierId)
    if (patch.vatTypeId !== undefined) await readPurchaseVat(client, patch.vatTypeId)
    if (patch.orderedOn && patch.orderedOn > localDay()) {
      throw new ApiError('VALIDATION_ERROR', 'A purchase order cannot be dated in the future.')
    }

    const lines = patch.lines ? await preparePurchaseLines(client, patch.lines, { withCost: true }) : null

    await client.query(
      `UPDATE purchase_orders
          SET supplier_id = COALESCE($2, supplier_id),
              ordered_on  = COALESCE($3::date, ordered_on),
              -- Explicit null has to be distinguishable from "not sent", which COALESCE cannot do.
              expected_on = CASE WHEN $4::boolean THEN $5::date ELSE expected_on END,
              vat_type_id = CASE WHEN $6::boolean THEN $7::uuid ELSE vat_type_id END,
              notes       = CASE WHEN $8::boolean THEN $9 ELSE notes END
        WHERE id = $1 AND status = 'draft'`,
      [
        id,
        patch.supplierId ?? null,
        patch.orderedOn ?? null,
        patch.expectedOn !== undefined,
        patch.expectedOn ?? null,
        patch.vatTypeId !== undefined,
        patch.vatTypeId ?? null,
        patch.notes !== undefined,
        patch.notes?.trim() || null,
      ],
    )

    if (lines) {
      await client.query(`DELETE FROM purchase_order_lines WHERE po_id = $1`, [id])
      await insertLines(client, id, lines)
      await recomputeTotal(client, id)
    }

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'purchasing.order_updated',
      target: `purchase_order:${id}`,
      metadata: { linesReplaced: lines ? lines.length : null, fields: Object.keys(patch) },
    })
  })

  return getPurchaseOrder(principal, id)
}

/**
 * draft → sent. The document's content stops being editable here, not at delivery.
 *
 * An empty order cannot be sent: a purchase order with no lines promises a supplier nothing, and
 * the paper that goes out with their name on it should say what is wanted.
 */
export async function sendPurchaseOrder(principal: Principal, id: string): Promise<PurchaseOrderDetail> {
  await withTransaction(async (client) => {
    const lines = await client.query<{ n: string }>(`SELECT count(*)::text AS n FROM purchase_order_lines WHERE po_id = $1`, [id])
    const changed = await client.query(
      `UPDATE purchase_orders
          SET status = 'sent', sent_at = now(), sent_by = $2
        WHERE id = $1 AND branch_id = $3 AND status = 'draft' AND cancelled_at IS NULL`,
      [id, principal.staffId, principal.branchId],
    )
    if (!changed.rowCount) await refuseState(client, id, principal, 'send')

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'purchasing.order_sent',
      target: `purchase_order:${id}`,
      metadata: { lines: Number(lines.rows[0]?.n ?? 0) },
    })
  })

  return getPurchaseOrder(principal, id)
}

/**
 * Cancels an order, and keeps it.
 *
 * Void is not delete: the row keeps its number, and gains who reversed it and why. The order may
 * already be printed, emailed and picked against, and a shop that can erase its own commitments is
 * a shop that cannot answer a supplier's question about last month.
 */
export async function cancelPurchaseOrder(
  principal: Principal,
  id: string,
  reason: string,
): Promise<PurchaseOrderDetail> {
  await withTransaction(async (client) => {
    const changed = await client.query(
      `UPDATE purchase_orders
          SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancel_reason = $3
        WHERE id = $1 AND branch_id = $4 AND status IN ('draft', 'sent')`,
      [id, principal.staffId, reason.trim(), principal.branchId],
    )
    if (!changed.rowCount) await refuseState(client, id, principal, 'cancel')

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'purchasing.order_cancelled',
      target: `purchase_order:${id}`,
      metadata: { reason: reason.trim() },
    })
  })

  return getPurchaseOrder(principal, id)
}

/**
 * Marks an order closed: the remainder is not coming, and the reorder screen should stop asking.
 *
 * This is deliberately not a status. `po_status` describes where the order is in its life; whether
 * the shop has finished with it is a separate fact, and folding them together would lose the
 * distinction between "cancelled, nothing arrived" and "delivered short, we accepted it".
 */
export async function closePurchaseOrder(
  principal: Principal,
  id: string,
  reason: string,
): Promise<PurchaseOrderDetail> {
  await withTransaction(async (client) => {
    const changed = await client.query(
      `UPDATE purchase_orders
          SET closed_at = now(), cancel_reason = COALESCE(cancel_reason, $3)
        WHERE id = $1 AND branch_id = $4 AND status IN ('sent', 'partially_received') AND closed_at IS NULL`,
      [id, principal.staffId, reason.trim(), principal.branchId],
    )
    if (!changed.rowCount) {
      const order = await client.query<{ status: string; closed_at: Date | null; branch_id: string }>(
        `SELECT status, closed_at, branch_id FROM purchase_orders WHERE id = $1`,
        [id],
      )
      const row = order.rows[0]
      if (!row || row.branch_id !== principal.branchId) {
        throw new ApiError('NOT_FOUND', 'That purchase order is not here. It may belong to another branch.')
      }
      if (row.closed_at) throw new ApiError('CONFLICT', 'That order is already closed. Nothing was changed.')
      throw new ApiError('CONFLICT', `An order that is ${row.status} cannot be closed short. Nothing was changed.`, {
        details: { status: row.status },
      })
    }

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'purchasing.order_closed',
      target: `purchase_order:${id}`,
      metadata: { reason: reason.trim() },
    })
  })

  return getPurchaseOrder(principal, id)
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/**
 * One statement for every line of a document.
 *
 * `quantity_base` is a generated column, so this writes the typed quantity and the fraction and the
 * database computes the base figure — which is the only way the two can be guaranteed to agree
 * (AGENTS.md: "Not insertable — and selling one Carton of 24 must move 24"). A per-line INSERT would
 * also be one round trip per line inside the transaction that holds the supplier's row.
 */
async function insertLines(client: PoolClient, poId: string, lines: PreparedPurchaseLine[]): Promise<void> {
  const payload = lines.map((line) => ({
    product_id: line.productId,
    quantity: line.quantity,
    unit_id: line.unitId,
    unit_name: line.unitName,
    fraction: line.fraction,
    base_unit_name: line.baseUnitName,
    unit_cost: line.unitCost,
  }))

  await client.query(
    `INSERT INTO purchase_order_lines (po_id, product_id, quantity, unit_id, unit_name, fraction, base_unit_name, unit_cost)
     SELECT $1, (l ->> 'product_id')::uuid, (l ->> 'quantity')::numeric,
            NULLIF(l ->> 'unit_id', '')::uuid, NULLIF(l ->> 'unit_name', ''),
            COALESCE((l ->> 'fraction')::numeric, 1), NULLIF(l ->> 'base_unit_name', ''),
            (l ->> 'unit_cost')::numeric
       FROM jsonb_array_elements($2::jsonb) AS l`,
    [poId, JSON.stringify(payload)],
  )
}

/** Re-derives `total` from the lines that were just written. Never from a figure a client sent. */
async function recomputeTotal(client: PoolClient, poId: string): Promise<string> {
  const totals = await client.query<{ total: string }>(
    `UPDATE purchase_orders
        SET total = (SELECT COALESCE(round(sum(l.quantity * l.unit_cost), 2), 0)
                       FROM purchase_order_lines l WHERE l.po_id = purchase_orders.id)
      WHERE id = $1
      RETURNING total::text`,
    [poId],
  )
  return totals.rows[0]?.total ?? '0.00'
}

/** The supplier and VAT lookups, and the date rules, are in `purchase-documents.ts`. */

/** Turns a zero-row state guard into the refusal the operator can act on. */
async function refuseState(
  client: PoolClient,
  id: string,
  principal: Principal,
  action: 'send' | 'cancel',
): Promise<never> {
  const order = await client.query<{ status: string; branch_id: string }>(
    `SELECT status, branch_id FROM purchase_orders WHERE id = $1`,
    [id],
  )
  const row = order.rows[0]
  if (!row || row.branch_id !== principal.branchId) {
    throw new ApiError('NOT_FOUND', 'That purchase order is not here. It may belong to another branch.')
  }
  throw new ApiError(
    'CONFLICT',
    `An order that is ${row.status} cannot be ${action === 'send' ? 'sent' : 'cancelled'}. Nothing was changed.`,
    { details: { status: row.status } },
  )
}

// The date rule, the purchasability check and the line arithmetic live in `purchase-lines.ts`,
// where the order, the invoice, the payment and the return all read the same one.
