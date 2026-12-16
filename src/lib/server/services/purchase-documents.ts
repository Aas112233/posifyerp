import 'server-only'

// What every purchasing document shares: the supplier, the VAT type, the period and the back-date
// rule. `stock.ts` plays this role for the inventory documents — one module that owns the rules the
// endpoints would otherwise each restate slightly differently.
//
// WHY THESE FOUR THINGS AND NOT MORE
//   They are the four questions with the same answer in an order, an invoice, a payment and a
//   return, and each answer has a control in it. "Is this supplier still buyable from", "is this VAT
//   type a purchase one", "is the period the document is dated in still open", and "who is allowed to
//   date a document in the past" are exactly the places where a module written endpoint-by-endpoint
//   ends up with four subtly different rules and one of them forgotten.

import type { PoolClient } from 'pg'
import { ApiError } from '../http/errors'
import { PERMISSION, listAllows } from '@/lib/permission-match'
import { rolesHolding } from '../security/rbac'
import type { Principal } from '../security/session'
import { localDay } from './stock'
import type { PreparedPurchaseLine } from './purchase-lines'

export type SupplierRef = { id: string; name: string; termsDays: number }

/**
 * The supplier a document may name.
 *
 * A retired supplier stays readable — paper already printed names it, and a payables report that
 * cannot resolve a supplier is a report that cannot be reproduced. It refuses to be written to,
 * because ordering from or settling up with a supplier the shop has finished with is a decision the
 * owner makes by re-activating the row, not one a clerk makes by typing.
 */
export async function readSupplier(client: PoolClient, id: string): Promise<SupplierRef> {
  const row = await client.query<{ id: string; name: string; active: boolean; terms_days: number }>(
    `SELECT id, name, active, terms_days FROM suppliers WHERE id = $1`,
    [id],
  )
  const supplier = row.rows[0]
  if (!supplier) throw new ApiError('VALIDATION_ERROR', 'That supplier does not exist.')
  if (!supplier.active) {
    throw new ApiError(
      'CONFLICT',
      `${supplier.name} is retired. Re-activate the supplier before raising or settling a document against it.`,
    )
  }
  return { id: supplier.id, name: supplier.name, termsDays: supplier.terms_days }
}

export type VatRef = { id: string; name: string; rate: string }

/**
 * The purchase side of the one VAT master.
 *
 * The rate is read from the master and never accepted from the request: a document taxed at a rate
 * the caller supplied is a document whose VAT figure is whatever the caller wanted the tax return to
 * say. A sale-only type cannot be filed here, because it would claim input tax on a rate the shop
 * never charges.
 */
export async function readPurchaseVat(client: PoolClient, id: string | null | undefined): Promise<VatRef | null> {
  if (!id) return null
  const row = await client.query<{ id: string; name: string; rate: string }>(
    `SELECT id, name, rate::text FROM vat_types WHERE id = $1 AND kind IN ('purchase', 'both')`,
    [id],
  )
  const vat = row.rows[0]
  if (!vat) throw new ApiError('VALIDATION_ERROR', 'That VAT type does not exist, or does not apply to purchases.')
  return vat
}

/** The business day a document is dated, defaulting to today in the shop's own zone. */
export function documentDay(requested?: string): string {
  return requested ?? localDay()
}

/**
 * Refuses a backdate the caller is not entitled to, and a backdate with no reason for it.
 *
 * The reason is stored on the document rather than only in the audit row because the document is
 * what gets printed, filed and audited: an auditor reading a bill dated three weeks after the goods
 * arrived should be able to see why without asking anyone.
 */
export async function assertBackdatedIsAllowed(
  principal: Principal,
  on: string,
  reason: string | undefined,
  what: string,
): Promise<{ backdated: boolean; reason: string | null }> {
  const today = localDay()
  if (on > today) throw new ApiError('VALIDATION_ERROR', `${what} cannot be dated in the future.`)
  if (on === today) return { backdated: false, reason: null }

  if (!listAllows(principal.permissions, PERMISSION.purchasingBackdate)) {
    throw ApiError.forbidden(PERMISSION.purchasingBackdate, await rolesHolding(PERMISSION.purchasingBackdate))
  }
  const trimmed = reason?.trim()
  if (!trimmed || trimmed.length < 3) {
    throw new ApiError('VALIDATION_ERROR', `Say why this ${what.toLowerCase()} is dated earlier than today.`, {
      details: { field: 'backdateReason' },
    })
  }
  return { backdated: true, reason: trimmed }
}

/**
 * The day must sit in an open accounting period.
 *
 * Same rule, same wording, same ordering as the sale path (`services/sales.ts`): a document that
 * lands in a closed period changes a set of books somebody has already signed off, and the refusal
 * has to name the date it closed so the operator knows what to ask for.
 */
export async function assertOpenPeriod(client: PoolClient, branchId: string, on: string): Promise<void> {
  const period = await client.query<{ status: string; ends_on: Date }>(
    `SELECT status, ends_on FROM accounting_periods
      WHERE (branch_id = $1 OR branch_id IS NULL)
        AND $2::date >= starts_on AND $2::date <= ends_on
      ORDER BY branch_id NULLS LAST`,
    [branchId, on],
  )
  if (period.rowCount === 0) {
    throw new ApiError('VALIDATION_ERROR', 'No accounting period covers that date. Open it first.')
  }
  if (period.rows[0].status !== 'open') {
    throw ApiError.periodClosed(localDay(period.rows[0].ends_on))
  }
}

/**
 * The order an invoice is delivered against, when there is one.
 *
 * A draft cannot be delivered — it has not been sent to anybody, and posting a delivery against it
 * would make the shop's own note into the supplier's commitment. A cancelled or closed order cannot
 * be delivered either: both say the remainder is not coming, and stock that arrives against a
 * cancelled order belongs on an invoice raised without the reference.
 */
export async function readOrderForReceipt(
  client: PoolClient,
  poId: string,
  branchId: string,
): Promise<{ id: string; orderNo: string; status: string; supplierId: string; lines: OrderedLine[] }> {
  const header = await client.query<{ id: string; order_no: string; status: string; supplier_id: string }>(
    `SELECT id, order_no, status::text, supplier_id
       FROM purchase_orders
      WHERE id = $1 AND branch_id = $2
      FOR UPDATE`,
    [poId, branchId],
  )
  const order = header.rows[0]
  if (!order) throw new ApiError('NOT_FOUND', 'That purchase order is not here. It may belong to another branch.')
  if (order.status === 'draft') {
    throw new ApiError('CONFLICT', `${order.order_no} is still a draft. Send it before receiving against it.`)
  }
  if (order.status === 'cancelled') {
    throw new ApiError('CONFLICT', `${order.order_no} is cancelled. Raise the invoice without the order reference.`)
  }
  // `received` is deliberately not a refusal. An order that has been marked complete can still take
  // a late or replacement delivery, because the order's state is not the record that goods arrived —
  // the invoice is (AGENTS.md). Refusing the second invoice would push the shop to receive goods
  // with no order reference at all, which loses the link rather than the discipline.

  const lines = await client.query<{ id: string; product_id: string; quantity_base: string; invoiced_base: string }>(
    `SELECT id, product_id, quantity_base::text, invoiced_base::text
       FROM purchase_order_lines WHERE po_id = $1`,
    [poId],
  )

  return {
    id: order.id,
    orderNo: order.order_no,
    status: order.status,
    supplierId: order.supplier_id,
    lines: lines.rows.map((line) => ({
      id: line.id,
      productId: line.product_id,
      quantityBase: line.quantity_base,
      invoicedBase: line.invoiced_base,
    })),
  }
}

export type OrderedLine = { id: string; productId: string; quantityBase: string; invoicedBase: string }

/**
 * Marks the ordered lines as delivered and re-derives the order's state, once, in SQL.
 *
 * The state is computed from the line quantities rather than passed in, so two invoices arriving for
 * the same order in the same second cannot each decide the order is complete from the figure they
 * read before the other wrote. The UPDATE recomputes from the stored rows, which is the only version
 * of "is the order complete" that is true after both.
 */
export async function markOrderLinesInvoiced(
  client: PoolClient,
  poId: string,
  delivered: { productId: string; quantityBase: string }[],
): Promise<void> {
  await client.query(
    `UPDATE purchase_order_lines l
        SET invoiced_base = l.invoiced_base + d.quantity_base
       FROM (SELECT (row ->> 'product_id')::uuid AS product_id,
                    (row ->> 'quantity_base')::numeric AS quantity_base
               FROM jsonb_array_elements($2::jsonb) AS row) d
      WHERE l.po_id = $1 AND l.product_id = d.product_id`,
    [poId, JSON.stringify(delivered.map((line) => ({ product_id: line.productId, quantity_base: line.quantityBase })))],
  )

  // One statement, and the state is computed from the stored lines rather than from the figure this
  // transaction happens to be holding. Two invoices for one order, in the same second, both run this;
  // whichever commits last still cannot call the order complete unless every line is covered, and
  // neither can call it partial when nothing has been invoiced.
  await client.query(
    `UPDATE purchase_orders o
        SET status = CASE
                       WHEN o.status IN ('draft', 'cancelled') THEN o.status
                       WHEN NOT EXISTS (SELECT 1 FROM purchase_order_lines l WHERE l.po_id = o.id) THEN o.status
                       WHEN NOT EXISTS (
                                SELECT 1 FROM purchase_order_lines l
                                 WHERE l.po_id = o.id AND l.invoiced_base < l.quantity_base
                              ) THEN 'received'::po_status
                       WHEN EXISTS (
                                SELECT 1 FROM purchase_order_lines l
                                 WHERE l.po_id = o.id AND l.invoiced_base > 0
                              ) THEN 'partially_received'::po_status
                       ELSE o.status
                     END
      WHERE o.id = $1`,
    [poId],
  )
}

/** Lines the invoice may legitimately carry, matched against the order's products. */
export function assertLinesMatchOrder(
  order: { orderNo: string; lines: OrderedLine[] },
  lines: PreparedPurchaseLine[],
): Map<string, string> {
  const byProduct = new Map(order.lines.map((line) => [line.productId, line.id]))
  const unexpected = lines
    .filter((line) => !byProduct.has(line.productId))
    .map((line) => line.productId)

  if (unexpected.length) {
    throw new ApiError(
      'CONFLICT',
      `${order.orderNo} does not include every product on this invoice. Receive the rest on an invoice without the order reference, or amend the order first.`,
      { details: { productIds: unexpected } },
    )
  }
  return byProduct
}

// ---------------------------------------------------------------------------
// The request key this module stamps onto every document it writes
// ---------------------------------------------------------------------------

/**
 * The header the harness already validated and claimed.
 *
 * Read here rather than passed in because the handler context does not carry it, and read with the
 * same header name the harness itself uses (src/lib/server/http/route.ts) — a second spelling would
 * silently return null on every request and every document would be stamped with nothing, which is
 * the one failure this whole path exists to prevent. The harness has already rejected a missing or
 * malformed key before the handler runs, so the refusal below is a guard rather than the check.
 */
export function requireIdempotencyKey(request: Request): string {
  const key = request.headers.get('idempotency-key')
  if (!key) throw new ApiError('VALIDATION_ERROR', 'This operation needs an Idempotency-Key.')
  return key
}
