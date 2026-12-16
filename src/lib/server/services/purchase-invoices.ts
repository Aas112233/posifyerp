import 'server-only'

// Purchase invoices: the supplier's paper, the delivery and the payable — one document, one
// transaction, because in this shop they are the same event.
//
// WHY THIS IS ONE TRANSACTION AND NOT THREE CALLS
//   Receiving goods writes an invoice header, its lines, a stock level change, a movement per line,
//   the payable, the supplier's running balance, the ordered-versus-received state of the order it
//   answers, and the audit row. Any subset of those is a different set of books from the one the shop
//   signed: stock on a shelf with no payable, a payable for goods nobody counted in, a movement whose
//   invoice was never stored. So it happens in `withTransaction` or it does not happen (AGENTS.md:
//   one business event = one transaction).
//
// WHY THE MONEY ARITHMETIC IS IN SQL
//   `numeric(14,2)` is exact and JavaScript is not. The subtotal is `round(sum(quantity × unit_cost),
//   2)` over the lines as the paper states them, the tax is that subtotal net of discount at the
//   master's own rate, and the total is the sum of the pieces — all of it computed by the database
//   inside `INVOICE_TOTALS`, which the money suite extracts and runs. The client sends unit costs,
//   because those are the supplier's figures, and never a total, because that is the shop's.
//
// `stock_posted` IS THE RETRY GUARD
//   Set in the same transaction as the movements, and never by a separate call. An invoice that
//   cannot post (no lines, a product the branch cannot receive) is refused before the header exists,
//   so there is no half-delivered document to reason about.

import type { PoolClient } from 'pg'
import { query, withTransaction } from '../db/pool'
import { auditIn } from '../audit'
import { ApiError } from '../http/errors'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import type { Principal } from '../security/session'
import type { PurchaseInvoiceCreateInput, PurchaseInvoiceSearchQuery } from '../contracts/purchases'
import { nextReference, postStock } from './stock'
import { preparePurchaseLines } from './purchase-lines'
import {
  assertBackdatedIsAllowed,
  assertLinesMatchOrder,
  assertOpenPeriod,
  documentDay,
  markOrderLinesInvoiced,
  readOrderForReceipt,
  readPurchaseVat,
  readSupplier,
} from './purchase-documents'
import { z } from 'zod'

const invoiceCursorSchema = z.object({
  createdAt: z.string().min(10),
  id: z.string().uuid(),
})

export type PurchaseInvoiceSummary = {
  id: string
  invoiceNo: string
  supplierId: string
  supplierName: string
  supplierRef: string | null
  branchId: string
  branchName: string | null
  /** `YYYY-MM-DD` — the day on the paper. `createdAt` is when it was keyed. */
  issuedOn: string
  issuedAt: string
  createdAt: string
  createdBy: string | null
  creatorName: string | null
  subtotal: string
  discount: string
  tax: string
  freight: string
  total: string
  vatTypeId: string | null
  vatName: string | null
  vatRate: string | null
  notes: string | null
  stockPosted: boolean
  postedAt: string | null
  poId: string | null
  poNo: string | null
  backdated: boolean
  backdateReason: string | null
  /** The payable this invoice created. Its own row, in its own table, with its own number. */
  bill: {
    id: string
    billNo: string
    paid: string
    outstanding: string
    status: 'open' | 'part_paid' | 'paid'
    billedOn: string | null
    dueOn: string | null
    /** Derived from `due_on` against the clock, which is the only way it can be true. */
    overdue: boolean
  } | null
}

export type PurchaseInvoiceLine = {
  productId: string
  productName: string
  sku: string
  quantity: string
  quantityBase: string
  unitName: string | null
  fraction: string | null
  baseUnitName: string | null
  unitCost: string
  lineTotal: string
  poLineId: string | null
}

export type PurchaseInvoiceDetail = PurchaseInvoiceSummary & { lines: PurchaseInvoiceLine[] }

type InvoiceRow = {
  id: string
  invoice_no: string
  supplier_id: string
  supplier_name: string
  supplier_ref: string | null
  branch_id: string
  branch_name: string | null
  issued_on: string
  issued_at: Date
  created_at: Date
  created_by: string | null
  creator_name: string | null
  subtotal: string
  discount: string
  tax: string
  freight: string
  total: string
  vat_type_id: string | null
  vat_name: string | null
  vat_rate: string | null
  notes: string | null
  stock_posted: boolean
  posted_at: Date | null
  po_id: string | null
  po_no: string | null
  backdate_reason: string | null
  bill_id: string | null
  bill_no: string | null
  bill_paid: string | null
  bill_outstanding: string | null
  bill_status: 'open' | 'part_paid' | 'paid' | null
  billed_on: string | null
  due_on: string | null
  due_overdue: boolean | null
}

const asSummary = (row: InvoiceRow): PurchaseInvoiceSummary => ({
  id: row.id,
  invoiceNo: row.invoice_no,
  supplierId: row.supplier_id,
  supplierName: row.supplier_name,
  supplierRef: row.supplier_ref,
  branchId: row.branch_id,
  branchName: row.branch_name,
  issuedOn: row.issued_on,
  issuedAt: row.issued_at.toISOString(),
  createdAt: row.created_at.toISOString(),
  createdBy: row.created_by,
  creatorName: row.creator_name,
  subtotal: row.subtotal,
  discount: row.discount,
  tax: row.tax,
  freight: row.freight,
  total: row.total,
  vatTypeId: row.vat_type_id,
  vatName: row.vat_name,
  vatRate: row.vat_rate,
  notes: row.notes,
  stockPosted: row.stock_posted,
  postedAt: row.posted_at?.toISOString() ?? null,
  poId: row.po_id,
  poNo: row.po_no,
  backdated: row.backdate_reason !== null,
  backdateReason: row.backdate_reason,
  bill:
    row.bill_id === null || row.bill_no === null || row.bill_status === null
      ? null
      : {
          id: row.bill_id,
          billNo: row.bill_no,
          paid: row.bill_paid ?? '0.00',
          // `total - paid`, computed by the database in the projection below. Never here: a payable
          // that passes through a JavaScript number on its way to the screen is a payable that can
          // be a cent wrong and no cheaper to fix afterwards.
          outstanding: row.bill_outstanding ?? '0.00',
          status: row.bill_status,
          billedOn: row.billed_on,
          dueOn: row.due_on,
          overdue: row.due_overdue === true,
        },
})

const SELECT_INVOICE = `
  SELECT i.id,
         i.invoice_no,
         i.supplier_id,
         s.name AS supplier_name,
         i.supplier_ref,
         i.branch_id,
         b.name AS branch_name,
         to_char(i.issued_at, 'YYYY-MM-DD') AS issued_on,
         i.issued_at,
         i.created_at,
         i.created_by,
         st.name AS creator_name,
         i.subtotal::text,
         i.discount::text,
         i.tax::text,
         i.freight::text,
         i.total::text,
         i.vat_type_id,
         v.name AS vat_name,
         v.rate::text AS vat_rate,
         i.notes,
         i.stock_posted,
         i.posted_at,
         i.po_id,
         po.order_no AS po_no,
         i.backdate_reason,
         sb.id AS bill_id,
         sb.bill_no,
         sb.paid::text AS bill_paid,
         (sb.total - sb.paid)::text AS bill_outstanding,
         sb.status AS bill_status,
         to_char(sb.billed_on, 'YYYY-MM-DD') AS billed_on,
         to_char(sb.due_on, 'YYYY-MM-DD') AS due_on,
         (sb.due_on IS NOT NULL AND sb.due_on < CURRENT_DATE AND sb.paid < sb.total) AS due_overdue
    FROM purchase_invoices i
    JOIN suppliers s ON s.id = i.supplier_id
    LEFT JOIN branches b ON b.id = i.branch_id
    LEFT JOIN staff st ON st.id = i.created_by
    LEFT JOIN vat_types v ON v.id = i.vat_type_id
    LEFT JOIN purchase_orders po ON po.id = i.po_id
    LEFT JOIN supplier_bills sb ON sb.invoice_id = i.id`

/**
 * Every figure on an invoice, derived from the line detail and the VAT master.
 *
 * This is the statement the money suite runs (`verify:money` pulls it out of this file rather than
 * keeping a copy), so a pass means the arithmetic the application uses is the arithmetic that was
 * checked. `discount_too_large` is returned rather than raised in SQL because the refusal has to be
 * an API error with a field on it, not a check violation three statements after the header.
 */
export const INVOICE_TOTALS = `
  WITH lines AS (
    SELECT (l ->> 'quantity')::numeric AS quantity,
           (l ->> 'unit_cost')::numeric AS unit_cost
      FROM jsonb_array_elements($1::jsonb) AS l
  ),
  goods AS (
    SELECT round(COALESCE(sum(quantity * unit_cost), 0), 2) AS subtotal,
           count(*)::int AS line_count
      FROM lines
  ),
  net AS (
    SELECT goods.subtotal,
           goods.line_count,
           round(goods.subtotal - $2::numeric, 2) AS taxable
      FROM goods
  )
  SELECT net.subtotal::text,
         net.line_count,
         (net.subtotal < $2::numeric) AS discount_too_large,
         round(net.taxable * COALESCE($3::numeric, 0) / 100, 2)::text AS tax,
         round(net.taxable
               + round(net.taxable * COALESCE($3::numeric, 0) / 100, 2)
               + $4::numeric, 2)::text AS total
    FROM net`

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function listPurchaseInvoices(
  principal: Principal,
  params: PurchaseInvoiceSearchQuery,
): Promise<CursorPage<PurchaseInvoiceSummary>> {
  const cursor = params.cursor
    ? invoiceCursorSchema.parse(decodeCursor(params.cursor, invoiceCursorSchema))
    : null

  const rows = await query<InvoiceRow>(
    `${SELECT_INVOICE}
      WHERE i.branch_id = $1
        AND ($2::uuid IS NULL OR i.supplier_id = $2::uuid)
        AND ($3::uuid IS NULL OR i.po_id = $3::uuid)
        AND ($4::boolean IS NOT TRUE OR (sb.paid IS NOT NULL AND sb.paid < sb.total))
        AND ($5::text IS NULL OR i.invoice_no ILIKE '%' || $5 || '%' OR i.supplier_ref ILIKE '%' || $5 || '%')
        AND ($6::timestamptz IS NULL OR (i.created_at, i.id) < ($6::timestamptz, $7::uuid))
      ORDER BY i.created_at DESC, i.id DESC
      LIMIT $8`,
    [
      principal.branchId,
      params.supplierId ?? null,
      params.poId ?? null,
      params.outstandingOnly === true,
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

/**
 * One invoice, its lines and its payable.
 *
 * Read-scoped by the branch in the WHERE clause rather than fetched and compared afterwards: the id
 * in the URL is client input, and a check performed after the row is in memory is a check the next
 * endpoint forgets.
 */
/** One invoice, its lines and its payable. */
export async function getPurchaseInvoice(principal: Principal, id: string): Promise<PurchaseInvoiceDetail> {
  const header = await query<InvoiceRow>(`${SELECT_INVOICE} WHERE i.id = $1 AND i.branch_id = $2`, [
    id,
    principal.branchId,
  ])
  const row = header.rows[0]
  if (!row) throw new ApiError('NOT_FOUND', 'That invoice is not here. It may belong to another branch.')

  const lines = await query<{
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
    po_line_id: string | null
  }>(
    `SELECT l.product_id, p.name AS product_name, p.sku,
            l.quantity::text, l.quantity_base::text, l.unit_name, l.fraction::text, l.base_unit_name,
            l.unit_cost::text, round(l.quantity * l.unit_cost, 2)::text AS line_total, l.po_line_id
       FROM purchase_invoice_lines l
       JOIN products p ON p.id = l.product_id
      WHERE l.invoice_id = $1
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
      quantityBase: line.quantity_base,
      unitName: line.unit_name,
      fraction: line.fraction,
      baseUnitName: line.base_unit_name,
      unitCost: line.unit_cost,
      lineTotal: line.line_total,
      poLineId: line.po_line_id,
    })),
  }
}

// ---------------------------------------------------------------------------
// Receiving
// ---------------------------------------------------------------------------

/**
 * Posts a delivery and its payable.
 *
 * ORDER OF WORK, AND WHY EVERY STEP IS BEFORE THE FIRST WRITE
 *   1. The day: not in the future, inside an open period, and back-dated only by someone entitled
 *      to say why.
 *   2. The supplier and the VAT type — both read from the masters, neither accepted as a figure.
 *   3. The lines: units resolved against each product, base quantities multiplied out once, every
 *      product still purchasable.
 *   4. The order, if named: it must be this branch's, must not be a draft or cancelled, and must
 *      contain every product on the invoice.
 *   5. The totals, computed by `INVOICE_TOTALS` from the line detail.
 *   6. The number, allocated by the database.
 *   Then, and only then: header → lines → stock → `stock_posted` → payable → order state → audit.
 *   A refusal at step 3 or 4 leaves no invoice, no number, no movement and no payable, which matters
 *   because the number is unique and a burned one is visible on the paper.
 */
export async function receivePurchaseInvoice(
  principal: Principal,
  input: PurchaseInvoiceCreateInput,
  idempotencyKey: string,
): Promise<PurchaseInvoiceDetail> {
  const issuedOn = documentDay(input.issuedOn)
  const backdate = await assertBackdatedIsAllowed(principal, issuedOn, input.backdateReason, 'A purchase invoice')

  const invoiceId = await withTransaction(async (client) => {
    // The goods and the money both belong to a period, and that period has to still be open.
    await assertOpenPeriod(client, principal.branchId, issuedOn)

    const supplier = await readSupplier(client, input.supplierId)
    const vat = await readPurchaseVat(client, input.vatTypeId)
    const lines = await preparePurchaseLines(client, input.lines, { withCost: true })

    // The order is a reference, not a straitjacket: the invoice decides what arrived, and a short
    // or over delivery is recorded rather than refused. What it does refuse is an invoice claiming
    // to deliver a different supplier's order, or products that were never on it — either of which
    // would make the order's received state a fiction.
    let order: Awaited<ReturnType<typeof readOrderForReceipt>> | null = null
    let poLineByProduct = new Map<string, string>()
    if (input.poId) {
      order = await readOrderForReceipt(client, input.poId, principal.branchId)
      if (order.supplierId !== input.supplierId) {
        throw new ApiError(
          'CONFLICT',
          `${order.orderNo} was raised on a different supplier, so it cannot be delivered by ${supplier.name}. Invoice the delivery without the order reference, or raise the order on this supplier.`,
        )
      }
      poLineByProduct = assertLinesMatchOrder(order, lines)
    }

    const totals = await client.query<{
      subtotal: string
      line_count: number
      discount_too_large: boolean
      tax: string
      total: string
    }>(INVOICE_TOTALS, [linePayload(lines, poLineByProduct), input.discount, vat?.rate ?? null, input.freight])
    const figures = totals.rows[0]!
    if (figures.discount_too_large) {
      throw new ApiError('VALIDATION_ERROR', 'The discount is larger than the goods on this invoice.', {
        details: { field: 'discount' },
      })
    }
    if (Number(figures.total) <= 0) {
      // A zero-total invoice would put goods on the shelf and create a payable of nothing, which is
      // a free-delivery document with no approval behind it. Gifts and samples belong on a
      // correction with a reason, not on a paper that claims to be a bill.
      throw new ApiError('VALIDATION_ERROR', 'This invoice comes to nothing. A delivery with no value is a stock correction.')
    }

    const invoiceNo = await nextReference(client, 'PINV', issuedOn)

    // `issued_at` is the day on the paper, at midnight in the shop's own zone; `created_at` is the
    // instant it was keyed. They differ on every late-paperwork invoice, and the line table's
    // partition key is `issued_at`, which is why the day lives here as a timestamp.
    const header = await client.query<{ id: string }>(
      `INSERT INTO purchase_invoices
           (invoice_no, supplier_id, branch_id, supplier_ref, subtotal, discount, tax, vat_type_id,
            freight, total, notes, issued_at, stock_posted, created_by, created_at, backdated_by,
            backdate_reason, po_id, idempotency_key)
       VALUES ($1, $2, $3, $4, $5::numeric, $6::numeric, $7::numeric, $8, $9::numeric, $10::numeric,
               $11, $12::date::timestamptz, false, $13, now(), $14, $15, $16, $17)
       RETURNING id`,
      [
        invoiceNo,
        supplier.id,
        principal.branchId,
        input.supplierRef?.trim() || null,
        figures.subtotal,
        input.discount,
        figures.tax,
        vat?.id ?? null,
        input.freight,
        figures.total,
        input.notes?.trim() || null,
        issuedOn,
        principal.staffId,
        backdate.backdated ? principal.staffId : null,
        backdate.reason,
        order?.id ?? null,
        idempotencyKey,
      ],
    )
    const id = header.rows[0]!.id

    await insertInvoiceLines(client, id, supplier.id, issuedOn, linePayload(lines, poLineByProduct))

    // Stock, through the one writer that owns `stock_levels` and `stock_movements` for documents
    // other than the till's (see the note at the top of `stock.ts`). Positive, so a product the
    // branch has never held gets its row created here rather than being silently refused.
    //
    // The note restates the quantity from the LINE's own unit snapshot rather than a fresh read of
    // the product, because the ledger entry describes this delivery, not whatever the catalogue says
    // the pack size is today.
    for (const line of lines) {
      const sized =
        line.fraction !== '1'
          ? `${Number(line.quantityBase)} ${line.baseUnitName ?? 'units'} (${line.unitName} ×${Number(line.fraction)})`
          : `${Number(line.quantityBase)} ${line.baseUnitName ?? 'units'}`
      await postStock(client, {
        productId: line.productId,
        branchId: principal.branchId,
        delta: line.quantityBase,
        type: 'purchase',
        reference: invoiceNo,
        note: `Received from ${supplier.name} on ${invoiceNo} - ${sized}`,
        staffId: principal.staffId,
      })
    }

    // The flag and the movements commit together or not at all: `stock_posted` is the record that
    // delivery happened, and it is written after the last movement and before anything that reads it.
    const posted = await client.query(
      `UPDATE purchase_invoices SET stock_posted = true, posted_at = now()
        WHERE id = $1 AND stock_posted = false`,
      [id],
    )
    if (!posted.rowCount) throw new ApiError('CONFLICT', 'That invoice has already been posted. Nothing was changed.')

    const bill = await writePayable(client, {
      invoiceId: id,
      invoiceNo,
      supplierId: supplier.id,
      supplierTermsDays: supplier.termsDays,
      total: figures.total,
      poId: order?.id ?? null,
      issuedOn,
      termsDays: input.termsDays,
      staffId: principal.staffId,
    })

    if (order) {
      await markOrderLinesInvoiced(
        client,
        order.id,
        lines.map((line) => ({ productId: line.productId, quantityBase: line.quantityBase })),
      )
    }

    // "What does this supplier sell us?" is answered from what they have actually delivered. It is
    // maintained here rather than typed on the supplier form, so the list cannot claim a relationship
    // that no document has ever evidenced.
    await client.query(
      `INSERT INTO supplier_products (supplier_id, product_id)
       SELECT $1, (l ->> 'product_id')::uuid FROM jsonb_array_elements($2::jsonb) AS l
       ON CONFLICT DO NOTHING`,
      [supplier.id, linePayload(lines, poLineByProduct)],
    )

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'purchasing.invoice_received',
      target: `purchase_invoice:${id}`,
      metadata: {
        invoiceNo,
        billNo: bill.billNo,
        supplier: supplier.name,
        issuedOn,
        backdated: backdate.backdated,
        lines: lines.length,
        total: figures.total,
        tax: figures.tax,
        po: order?.orderNo ?? null,
      },
    })

    return id
  })

  return getPurchaseInvoice(principal, invoiceId)
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

type InvoiceLinePayload = {
  product_id: string
  quantity: string
  quantity_base: string
  unit_id: string | null
  unit_name: string | null
  fraction: string
  base_unit_name: string | null
  unit_cost: string
  po_line_id: string | null
}

/**
 * The lines as one JSON array, in the column names the SQL binds them under.
 *
 * Built once and reused by the header totals, the line insert and the supplier-catalogue upsert, so
 * the three statements cannot be given three different versions of the same delivery.
 */
function linePayload(
  lines: {
    productId: string
    quantity: string
    quantityBase: string
    unitId: string | null
    unitName: string | null
    fraction: string
    baseUnitName: string | null
    unitCost: string | null
  }[],
  poLineByProduct: Map<string, string>,
): string {
  const payload: InvoiceLinePayload[] = lines.map((line) => ({
    product_id: line.productId,
    quantity: line.quantity,
    quantity_base: line.quantityBase,
    unit_id: line.unitId,
    unit_name: line.unitName,
    fraction: line.fraction,
    base_unit_name: line.baseUnitName,
    unit_cost: line.unitCost ?? '0',
    po_line_id: poLineByProduct.get(line.productId) ?? null,
  }))
  return JSON.stringify(payload)
}

/**
 * The invoice lines, with the denormalized copies the read model depends on.
 *
 * `issued_at` and `supplier_id` are copied from the header onto every line (0001's design): per-product
 * price history is then one index range scan — `WHERE product_id = $1 AND issued_at >= …` — instead of
 * a join across ten million lines, and the copy is written in the same statement as the line so it
 * cannot describe a different invoice.
 */
async function insertInvoiceLines(
  client: PoolClient,
  invoiceId: string,
  supplierId: string,
  issuedOn: string,
  payload: string,
): Promise<void> {
  const written = await client.query(
    `INSERT INTO purchase_invoice_lines
         (invoice_id, product_id, quantity, unit_id, unit_name, fraction, base_unit_name,
          unit_cost, issued_at, supplier_id, po_line_id)
     SELECT $1, (l ->> 'product_id')::uuid, (l ->> 'quantity')::numeric,
            NULLIF(l ->> 'unit_id', '')::uuid, NULLIF(l ->> 'unit_name', ''),
            COALESCE((l ->> 'fraction')::numeric, 1), NULLIF(l ->> 'base_unit_name', ''),
            (l ->> 'unit_cost')::numeric, $2::date::timestamptz, $3,
            NULLIF(l ->> 'po_line_id', '')::uuid
       FROM jsonb_array_elements($4::jsonb) AS l`,
    [invoiceId, issuedOn, supplierId, payload],
  )
  if (!written.rowCount) {
    // Unreachable while the contract requires a line, and still stated: an invoice with no line
    // detail is the one document this flow cannot exist as, because it cannot post anything.
    throw new ApiError('VALIDATION_ERROR', 'An invoice with no line detail cannot be posted.')
  }
}

/**
 * The payable, and the supplier's running balance, in the same transaction as the goods.
 *
 * The bill carries the invoice's number rather than one of its own: one document on paper, one
 * number on it, and no second sequence that could drift away from the first. The due date is the
 * invoice date plus the supplier's terms unless the paperwork states its own.
 */
async function writePayable(
  client: PoolClient,
  input: {
    invoiceId: string
    invoiceNo: string
    supplierId: string
    supplierTermsDays: number
    total: string
    poId: string | null
    issuedOn: string
    termsDays?: number
    staffId: string
  },
): Promise<{ billNo: string }> {
  const termsDays = input.termsDays ?? input.supplierTermsDays

  await client.query(
    `INSERT INTO supplier_bills (bill_no, supplier_id, po_id, total, paid, billed_on, due_on, invoice_id)
     VALUES ($1, $2, $3, $4::numeric, 0, $5::date,
             CASE WHEN $6::integer > 0 THEN ($5::date + make_interval(days => $6::integer))::date ELSE NULL END,
             $7)`,
    [input.invoiceNo, input.supplierId, input.poId, input.total, input.issuedOn, termsDays, input.invoiceId],
  )

  // The payable is what the shop owes, so the figure that every payables screen shows moves here —
  // in the transaction that creates the bill, never in a later sweep. `v_supplier_balance_drift`
  // reports a row if these two ever disagree.
  const moved = await client.query(
    `UPDATE suppliers SET balance = balance + $2::numeric WHERE id = $1`,
    [input.supplierId, input.total],
  )
  if (!moved.rowCount) {
    // The supplier was deleted between the read at the top of this transaction and here. Nothing
    // else can produce a zero-row result on this statement, and the FK would have refused the bill
    // anyway — but "nothing else can" is exactly what a money path may not assume.
    throw new ApiError('CONFLICT', 'That supplier no longer exists. Nothing was received.')
  }

  return { billNo: input.invoiceNo }
}
