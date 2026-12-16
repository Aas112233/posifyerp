import 'server-only'

// Purchase returns: goods going back to the supplier, and the payable going back with them.
//
// THE PRICE COMES OFF THE DELIVERY, NOT FROM THE OPERATOR
//   The sale-return path has the same rule and for the same reason: a line's money is stored, and a
//   refund is priced from it in the database. Here that control matters twice over, because the
//   "refund" is a credit against a supplier. A return that accepted a unit cost from the browser
//   could send back one carton at the price of ten, and the ledger would call it a fact. So this
//   module reads the invoice line's stored `unit_cost` and its unit snapshot, and the only input is
//   which product and how many.
//
// THE UNIT IS THE ONE THE GOODS ARRIVED IN
//   `purchase_return_lines` snapshots unit, fraction and cost (migration 0013) exactly as the invoice
//   lines do, and those snapshots are copied from the invoice line rather than re-read from the
//   product. A carton re-specified from 24 to 20 next year must not reinterpret what came back in
//   this one — and re-reading the product would also let a quantity typed in a unit the delivery never
//   used pass the "no more than arrived" check while describing a different amount of stock.
//
// THE CREDIT LANDS ON THE SUPPLIER
//   There is no cash-out path for a return: the schema has no payment-account link on
//   `purchase_returns`, and a till's drawer is the wrong place for supplier money. So the value
//   reduces `suppliers.balance`, and a balance that goes negative is a credit the shop holds and the
//   change that introduces bank/cash accounts pays out. `v_supplier_balance_drift` counts returns in
//   the reconciliation, so this cannot quietly diverge from the documents either.

import type { PoolClient } from 'pg'
import { query, withTransaction } from '../db/pool'
import { auditIn } from '../audit'
import { ApiError } from '../http/errors'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import type { Principal } from '../security/session'
import type { PurchaseReturnCreateInput, PurchaseReturnSearchQuery } from '../contracts/purchases'
import { nextReference, postStock } from './stock'
import { assertStorableQuantity } from './purchase-lines'
import { readSupplier } from './purchase-documents'
import { z } from 'zod'

const returnCursorSchema = z.object({
  createdAt: z.string().min(10),
  id: z.string().uuid(),
})

export type PurchaseReturnSummary = {
  id: string
  returnNo: string
  supplierId: string
  supplierName: string
  invoiceId: string | null
  invoiceNo: string | null
  amount: string
  reason: string | null
  createdBy: string | null
  creatorName: string | null
  createdAt: string
  lineCount: number
  /** Base units sent back, so a screen can show the quantity without re-multiplying anything. */
  baseQuantity: string
  /** The branches the lines came off. Multi-warehouse returns have more than one. */
  branchIds: string[]
}

export type PurchaseReturnLine = {
  productId: string
  productName: string
  sku: string
  branchId: string
  branchName: string | null
  quantity: string
  quantityBase: string
  unitName: string | null
  fraction: string | null
  baseUnitName: string | null
  unitCost: string
  lineTotal: string
}

export type PurchaseReturnDetail = PurchaseReturnSummary & { lines: PurchaseReturnLine[] }

type ReturnRow = {
  id: string
  return_no: string
  supplier_id: string
  supplier_name: string
  invoice_id: string | null
  invoice_no: string | null
  amount: string
  reason: string | null
  created_by: string | null
  creator_name: string | null
  created_at: Date
  line_count: string
  base_quantity: string
  branch_ids: string[] | null
}

const asSummary = (row: ReturnRow): PurchaseReturnSummary => ({
  id: row.id,
  returnNo: row.return_no,
  supplierId: row.supplier_id,
  supplierName: row.supplier_name,
  invoiceId: row.invoice_id,
  invoiceNo: row.invoice_no,
  amount: row.amount,
  reason: row.reason,
  createdBy: row.created_by,
  creatorName: row.creator_name,
  createdAt: row.created_at.toISOString(),
  lineCount: Number(row.line_count),
  baseQuantity: row.base_quantity,
  branchIds: row.branch_ids ?? [],
})

/**
 * A return, its credit and its lines.
 *
 * The line table has no branch on the header, deliberately (migration 0012): each line says which
 * shelf it came off, and the header's branch set is the answer to a different question — which
 * branches does this document touch — so it is aggregated here rather than stored twice.
 */
const SELECT_RETURN = `
  SELECT r.id,
         r.return_no,
         r.supplier_id,
         s.name AS supplier_name,
         r.invoice_id,
         i.invoice_no,
         r.amount::text,
         r.reason,
         r.created_by,
         st.name AS creator_name,
         r.created_at,
         COALESCE(li.line_count, 0) AS line_count,
         COALESCE(li.base_quantity, '0') AS base_quantity,
         li.branch_ids
    FROM purchase_returns r
    JOIN suppliers s ON s.id = r.supplier_id
    LEFT JOIN purchase_invoices i ON i.id = r.invoice_id
    LEFT JOIN staff st ON st.id = r.created_by
    LEFT JOIN LATERAL (
      SELECT count(*) AS line_count,
             round(sum(l.quantity_base), 3)::text AS base_quantity,
             array_agg(DISTINCT l.branch_id) AS branch_ids
        FROM purchase_return_lines l
       WHERE l.return_id = r.id
    ) li ON true`

/**
 * What may still come back, per product, on one delivery.
 *
 * `delivered_base` and `returned_base` are read in the same statement so the comparison cannot be
 * made against an already-returned figure from a previous page of work. The check this feeds is
 * re-asserted by the stock ledger anyway — you cannot send back stock the branch does not have — but
 * that guard refuses the wrong thing: a branch holding spare stock from a second delivery would let
 * an over-return against the first one through, and the credit would then be for goods the supplier
 * never sent on that paper.
 */
export const RETURNABLE_QUANTITIES = `
  SELECT il.product_id,
         il.quantity::text AS delivered_quantity,
         il.quantity_base::text AS delivered_base,
         il.unit_id::text,
         il.unit_name,
         il.fraction::text,
         il.base_unit_name,
         il.unit_cost::text,
         round(il.quantity * il.unit_cost, 2)::text AS delivered_value,
         COALESCE(rb.returned_base, '0') AS returned_base
    FROM purchase_invoice_lines il
    LEFT JOIN LATERAL (
      SELECT round(sum(rl.quantity_base), 3)::text AS returned_base
        FROM purchase_return_lines rl
        JOIN purchase_returns pr ON pr.id = rl.return_id
       WHERE pr.invoice_id = $1 AND rl.product_id = il.product_id
    ) rb ON true
   WHERE il.invoice_id = $1`

/** The credit's value, summed from the stored line money in `numeric`. */
export const RETURN_AMOUNT = `
  SELECT round(COALESCE(sum((l ->> 'quantity')::numeric * (l ->> 'unit_cost')::numeric), 0), 2)::text AS amount,
         count(*)::int AS line_count
    FROM jsonb_array_elements($1::jsonb) AS l`

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/**
 * Returns this branch was involved in.
 *
 * Scoped through the lines rather than a header column: a return can take goods off two shelves, and
 * a branch that appears in it can see it. That is the same reachability rule the stock ledger uses.
 */
export async function listPurchaseReturns(
  principal: Principal,
  params: PurchaseReturnSearchQuery,
): Promise<CursorPage<PurchaseReturnSummary>> {
  const cursor = params.cursor
    ? returnCursorSchema.parse(decodeCursor(params.cursor, returnCursorSchema))
    : null

  const rows = await query<ReturnRow>(
    `${SELECT_RETURN}
      WHERE ($1::uuid IS NULL OR r.supplier_id = $1::uuid)
        AND ($2::uuid IS NULL OR r.invoice_id = $2::uuid)
        AND ($3::text IS NULL OR r.return_no ILIKE '%' || $3 || '%')
        AND ($4::uuid IS NULL OR EXISTS (
              SELECT 1 FROM purchase_return_lines l
               WHERE l.return_id = r.id AND l.branch_id = $4::uuid
            ))
        AND ($5::timestamptz IS NULL OR (r.created_at, r.id) < ($5::timestamptz, $6::uuid))
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT $7`,
    [
      params.supplierId ?? null,
      params.invoiceId ?? null,
      params.q ?? null,
      principal.branchId,
      cursor?.createdAt ?? null,
      cursor?.id ?? null,
      params.limit + 1,
    ],
  )

  return toCursorPage(rows.rows.map(asSummary), params.limit, (row) =>
    encodeCursor({ createdAt: row.createdAt, id: row.id }),
  )
}

/** One return with its lines. Read-scoped through the lines, for the same reason as the list. */
export async function getPurchaseReturn(principal: Principal, id: string): Promise<PurchaseReturnDetail> {
  const header = await query<ReturnRow>(
    `${SELECT_RETURN} WHERE r.id = $1 AND EXISTS (
        SELECT 1 FROM purchase_return_lines l WHERE l.return_id = r.id AND l.branch_id = $2)`,
    [id, principal.branchId],
  )
  const row = header.rows[0]
  if (!row) throw new ApiError('NOT_FOUND', 'That return is not here. It may belong to another branch.')

  const lines = await query<{
    product_id: string
    product_name: string
    sku: string
    branch_id: string
    branch_name: string | null
    quantity: string
    quantity_base: string
    unit_name: string | null
    fraction: string | null
    base_unit_name: string | null
    unit_cost: string
    line_total: string
  }>(
    `SELECT l.product_id, p.name AS product_name, p.sku, l.branch_id, b.name AS branch_name,
            l.quantity::text, l.quantity_base::text, l.unit_name, l.fraction::text, l.base_unit_name,
            l.unit_cost::text, round(l.quantity * l.unit_cost, 2)::text AS line_total
       FROM purchase_return_lines l
       JOIN products p ON p.id = l.product_id
       LEFT JOIN branches b ON b.id = l.branch_id
      WHERE l.return_id = $1
      ORDER BY p.name, p.sku`,
    [id],
  )

  return {
    ...asSummary(row),
    lines: lines.rows.map((line) => ({
      productId: line.product_id,
      productName: line.product_name,
      sku: line.sku,
      branchId: line.branch_id,
      branchName: line.branch_name,
      quantity: line.quantity,
      quantityBase: line.quantity_base,
      unitName: line.unit_name,
      fraction: line.fraction,
      baseUnitName: line.base_unit_name,
      unitCost: line.unit_cost,
      lineTotal: line.line_total,
    })),
  }
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/**
 * Sends goods back against a delivery and credits the supplier for them.
 *
 * ORDER OF WORK
 *   1. The delivery: this branch must have received it, and it must name the products being returned.
 *   2. The supplier: still writable (a retired supplier can still be owed, but not transacted with).
 *   3. What may still come back, per product, including everything already returned against that
 *      delivery.
 *   4. The lines, priced and unit-snapshotted from the invoice's own rows.
 *   5. The credit's total, in SQL.
 *   6. The number, then header → lines → stock → credit → audit.
 *
 * The invoice row is locked for the whole of it (`FOR UPDATE`), which is what makes step 3 mean
 * something: two people returning the same carton at the same second would otherwise each read
 * "nothing returned yet" and each take the credit.
 */
export async function createPurchaseReturn(
  principal: Principal,
  input: PurchaseReturnCreateInput,
  idempotencyKey: string,
): Promise<PurchaseReturnDetail> {
  const returnId = await withTransaction(async (client) => {
    const invoice = await client.query<{
      id: string
      invoice_no: string
      supplier_id: string
      branch_id: string
      stock_posted: boolean
    }>(
      `SELECT id, invoice_no, supplier_id, branch_id, stock_posted
         FROM purchase_invoices
        WHERE id = $1 AND branch_id = $2
        FOR UPDATE`,
      [input.invoiceId, principal.branchId],
    )
    const delivery = invoice.rows[0]
    if (!delivery) {
      throw new ApiError('NOT_FOUND', 'That invoice is not here. It may belong to another branch.')
    }
    if (!delivery.stock_posted) {
      throw new ApiError('CONFLICT', `${delivery.invoice_no} never posted stock, so there is nothing to return.`)
    }

    const supplier = await readSupplier(client, delivery.supplier_id)

    const deliverable = await client.query<{
      product_id: string
      delivered_quantity: string
      delivered_base: string
      unit_id: string | null
      unit_name: string | null
      fraction: string
      base_unit_name: string | null
      unit_cost: string
      delivered_value: string
      returned_base: string
    }>(RETURNABLE_QUANTITIES, [delivery.id])
    const byProduct = new Map(deliverable.rows.map((row) => [row.product_id, row]))

    const unknown = input.lines
      .filter((line) => !byProduct.has(line.productId))
      .map((line) => line.productId)
    if (unknown.length) {
      throw new ApiError(
        'CONFLICT',
        `${delivery.invoice_no} did not deliver every product on this return. Nothing was sent back.`,
        { details: { productIds: unknown } },
      )
    }

    const lines: ReturnedLine[] = []
    const over = [] as { name: string; requested: string; available: string }[]
    for (const line of input.lines) {
      const delivered = byProduct.get(line.productId)!
      const quantity = assertStorableQuantity(line.quantity)
      const base = round3((Number(quantity) * Number(delivered.fraction)).toString())
      const remaining = round3(Number(delivered.delivered_base) - Number(delivered.returned_base))
      if (Number(base) > Number(remaining)) {
        over.push({ name: line.productId, requested: base, available: remaining })
        continue
      }
      lines.push({
        productId: line.productId,
        quantity,
        quantityBase: base,
        unitId: delivered.unit_id,
        unitName: delivered.unit_name,
        fraction: delivered.fraction,
        baseUnitName: delivered.base_unit_name,
        unitCost: delivered.unit_cost,
      })
    }

    if (over.length) {
      throw new ApiError(
        'CONFLICT',
        `You cannot return more than ${delivery.invoice_no} delivered.`,
        { details: { over: over.map((item) => ({ productId: item.name, requestedBase: item.requested, availableBase: item.available })) } },
      )
    }

    const amount = await client.query<{ amount: string; line_count: number }>(RETURN_AMOUNT, [
      JSON.stringify(lines.map(toPayload)),
    ])
    const credit = amount.rows[0]!

    const returnNo = await nextReference(client, 'PRT')

    const header = await client.query<{ id: string }>(
      `INSERT INTO purchase_returns
           (return_no, supplier_id, amount, reason, warehouse_mode, created_by, invoice_id, idempotency_key)
       VALUES ($1, $2, $3::numeric, $4, 'single', $5, $6, $7)
       RETURNING id`,
      [returnNo, supplier.id, credit.amount, input.reason.trim(), principal.staffId, delivery.id, idempotencyKey],
    )
    const id = header.rows[0]!.id

    await insertReturnLines(client, id, principal.branchId, lines)

    // Stock leaves through the one writer that owns the levels and the movements, and its guard is
    // the refusal: a branch cannot return stock it does not have, whatever the paperwork claims.
    for (const line of lines) {
      const sized =
        line.fraction !== '1'
          ? `${Number(line.quantityBase)} ${line.baseUnitName ?? 'units'} (${line.unitName} ×${Number(line.fraction)})`
          : `${Number(line.quantityBase)} ${line.baseUnitName ?? 'units'}`
      await postStock(client, {
        productId: line.productId,
        branchId: principal.branchId,
        delta: `-${line.quantityBase}`,
        type: 'return',
        reference: returnNo,
        note: `Returned to ${supplier.name} against ${delivery.invoice_no} - ${sized}`,
        staffId: principal.staffId,
      })
    }

    const credited = await client.query(
      `UPDATE suppliers SET balance = balance - $2::numeric WHERE id = $1`,
      [supplier.id, credit.amount],
    )
    if (!credited.rowCount) throw new ApiError('CONFLICT', 'That supplier no longer exists. Nothing was returned.')

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'purchasing.return_created',
      target: `purchase_return:${id}`,
      metadata: {
        returnNo,
        invoiceNo: delivery.invoice_no,
        supplier: supplier.name,
        lines: lines.length,
        amount: credit.amount,
        reason: input.reason.trim(),
      },
    })

    return id
  })

  return getPurchaseReturn(principal, returnId)
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

type ReturnedLine = {
  productId: string
  quantity: string
  quantityBase: string
  unitId: string | null
  unitName: string | null
  fraction: string
  baseUnitName: string | null
  unitCost: string
}

type ReturnLinePayload = {
  product_id: string
  quantity: string
  unit_id: string | null
  unit_name: string | null
  fraction: string
  base_unit_name: string | null
  unit_cost: string
}

const toPayload = (line: ReturnedLine): ReturnLinePayload => ({
  product_id: line.productId,
  quantity: line.quantity,
  unit_id: line.unitId,
  unit_name: line.unitName,
  fraction: line.fraction,
  base_unit_name: line.baseUnitName,
  unit_cost: line.unitCost,
})

/**
 * The return lines, with the unit and price copied from the delivery.
 *
 * `quantity_base` is generated from `quantity × fraction` by the database, which is the only way the
 * stored typed quantity and the figure the ledger moved can be guaranteed to describe the same goods.
 */
async function insertReturnLines(
  client: PoolClient,
  returnId: string,
  branchId: string,
  lines: ReturnedLine[],
): Promise<void> {
  const written = await client.query(
    `INSERT INTO purchase_return_lines
         (return_id, product_id, branch_id, quantity, unit_id, unit_name, fraction, base_unit_name, unit_cost)
     SELECT $1, (l ->> 'product_id')::uuid, $2, (l ->> 'quantity')::numeric,
            NULLIF(l ->> 'unit_id', '')::uuid, NULLIF(l ->> 'unit_name', ''),
            COALESCE((l ->> 'fraction')::numeric, 1), NULLIF(l ->> 'base_unit_name', ''),
            (l ->> 'unit_cost')::numeric
       FROM jsonb_array_elements($3::jsonb) AS l`,
    [returnId, branchId, JSON.stringify(lines.map(toPayload))],
  )
  if (!written.rowCount) {
    throw new ApiError('VALIDATION_ERROR', 'A return needs at least one line.')
  }
}

/** Three-decimal rounding for base quantities, once, on the way in. */
function round3(value: number | string): string {
  const scaled = Math.round(Number(value) * 1000)
  return (scaled / 1000).toFixed(3)
}
