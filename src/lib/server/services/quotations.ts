import 'server-only'

import { z } from 'zod'
import { listAllows, PERMISSION } from '@/lib/permission-match'
import { query, withTransaction } from '../db/pool'
import { localDay } from '@/lib/dates'
import { ApiError } from '../http/errors'
import { rolesHolding } from '../security/rbac'
import { auditIn } from '../audit'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import type { Principal } from '../security/session'
import type { CreateSaleInput } from './sales'
import { createSaleWithin } from './sales'
import type {
  QuotationCreateInput,
  QuotationDeclineInput,
  QuotationConvertInput,
  QuotationListQuery,
} from '../contracts/quotations'

// Quotations — paper that promises a price, and the one step that turns it into money.
//
// WHAT A QUOTE IS NOT
//   Not a sale. No stock is reserved, no drawer moves, no receipt number is spent. A shop
//   that reserved stock on quotes would sell the shelf to whoever asked nicely and watch
//   real counters fail on phantom shortages.
//
// WHAT IS SNAPSHOT, WHAT IS READ LIVE
//   Lines snapshot unit, fraction, price and line total exactly as `sale_items` does: a
//   quote handed over yesterday must read the same tomorrow, whatever the catalogue does.
//   The product NAME is read live for display — a rename changes the label, not the money.
//
// THE TOTAL IS DERIVED, NEVER ASSERTED
//   `quotations.total` exists because the baseline demands a NOT NULL money column, but the
//   lines are its only source: the header is created at zero, the priced lines are written,
//   and the header totals are recomputed FROM those rows inside the same transaction. A
//   figure typed twice is a figure that can drift.
//
// CONVERSION IS ONE TRANSACTION
//   Locking the quote, writing the sale (`createSaleWithin`) and recording the link share
//   one transaction. A convert that committed the sale in one transaction and marked the
//   quote in another leaves a window where the quote still reads `open` — a second convert
//   sells the same basket twice. The row lock serialises; `WHERE status = 'open'` on the
//   link is the belt.
//
// THE PROMISED PRICE VS THE RECEIPT
//   The sale contract refuses client prices — so conversion re-prices the carried lines at
//   TODAY'S catalogue prices, and the response carries both figures: `quotation.total` (the
//   promise) beside `receipt.total` (the document). A price that moved between quote and
//   sale is then visible at the counter rather than a surprise in the day's figures.

const uuid = z.string().uuid()
const quotationCursorSchema = z.object({ createdAt: z.string().min(10), id: uuid })

export type QuotationRow = {
  id: string
  quoteNo: string
  status: string
  total: string
  subtotal: string
  discount: string
  tax: string
  validUntil: string | null
  customerName: string | null
  staffName: string | null
  lineCount: number
  createdAt: string
  /** Display fact: an open quote past `valid_until` no longer binds the shop. */
  expired: boolean
}

export type QuotationLine = {
  productId: string
  name: string | null
  quantity: string
  unitName: string | null
  unitPrice: string
  discount: string
  lineTotal: string
}

export type Quotation = QuotationRow & {
  branchName: string | null
  note: string | null
  vatRate: string
  taxInclusive: boolean
  convertedSaleId: string | null
  convertedSaleNo: string | null
  declinedReason: string | null
  lines: QuotationLine[]
}

/** `date` columns arrive as Date at LOCAL midnight; UTC-formatting them shifts the day back. */
const isoDay = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

function headerDto(row: Record<string, unknown>, today: string): QuotationRow {
  return {
    id: row.id as string,
    quoteNo: row.quote_no as string,
    status: row.status as string,
    total: row.total as string,
    subtotal: row.subtotal as string,
    discount: row.discount as string,
    tax: row.tax as string,
    validUntil: (row.valid_until as string | null) ?? null,
    customerName: (row.customer_name as string | null) ?? null,
    staffName: (row.staff_name as string | null) ?? null,
    lineCount: Number(row.line_count ?? 0),
    createdAt: (row.created_at as Date).toISOString(),
    expired: row.status === 'open' && !!row.valid_until && (row.valid_until as string) < today,
  }
}

const HEADER_SELECT = `
  SELECT q.id, q.quote_no, q.status, q.total::text, q.subtotal::text, q.discount::text,
         q.tax::text, to_char(q.valid_until, 'YYYY-MM-DD') AS valid_until,
         q.note, q.vat_rate::text, q.tax_inclusive, q.converted_sale_id,
         s.receipt_no AS converted_sale_no, q.declined_reason, q.created_at,
         c.name AS customer_name, st.name AS staff_name, b.name AS branch_name,
         COALESCE((SELECT count(*) FROM quotation_items qi WHERE qi.quote_id = q.id), 0) AS line_count
    FROM quotations q
    LEFT JOIN customers c ON c.id = q.customer_id
    LEFT JOIN staff st ON st.id = q.staff_id
    LEFT JOIN sales s ON s.id = q.converted_sale_id
    LEFT JOIN branches b ON b.id = q.branch_id`

export async function listQuotations(
  principal: Principal,
  params: QuotationListQuery,
): Promise<CursorPage<QuotationRow>> {
  const today = localDay()
  const cursor = params.cursor
    ? quotationCursorSchema.parse(decodeCursor(params.cursor, quotationCursorSchema))
    : null

  const rows = await query<Record<string, unknown>>(
    `${HEADER_SELECT.replace('q.created_at,', 'q.created_at,')}
      WHERE q.branch_id = $1
        AND ($2::text IS NULL OR q.status = $2)
        AND ($3::text IS NULL OR q.quote_no = $3)
        AND ($4::timestamptz IS NULL OR (q.created_at, q.id) < ($4::timestamptz, $5::uuid))
      ORDER BY q.created_at DESC, q.id DESC
      LIMIT $6`,
    [
      principal.branchId,
      params.status ?? null,
      params.quote ?? null,
      cursor?.createdAt ?? null,
      cursor?.id ?? null,
      params.limit + 1,
    ],
  )

  return toCursorPage(
    rows.rows.map((row) => headerDto(row, today)),
    params.limit,
    (row) => encodeCursor({ createdAt: row.createdAt, id: row.id }),
  )
}

export async function getQuotation(principal: Principal, id: string): Promise<Quotation> {
  const head = await query<Record<string, unknown>>(`${HEADER_SELECT} WHERE q.id = $1 AND q.branch_id = $2`, [
    id,
    principal.branchId,
  ])
  const row = head.rows[0]
  if (!row) throw new ApiError('NOT_FOUND', 'That quotation is not at this branch.')

  const items = await query<QuotationLine>(
    `SELECT qi.product_id AS "productId", p.name,
            qi.quantity::text AS "quantity", qi.unit_name AS "unitName",
            qi.unit_price::text AS "unitPrice", qi.discount::text AS "discount",
            qi.line_total::text AS "lineTotal"
       FROM quotation_items qi
       LEFT JOIN products p ON p.id = qi.product_id
      WHERE qi.quote_id = $1
      ORDER BY p.name, qi.id`,
    [id],
  )

  return {
    ...headerDto(row, localDay()),
    branchName: (row.branch_name as string | null) ?? null,
    note: (row.note as string | null) ?? null,
    vatRate: row.vat_rate as string,
    taxInclusive: Boolean(row.tax_inclusive),
    convertedSaleId: (row.converted_sale_id as string | null) ?? null,
    convertedSaleNo: (row.converted_sale_no as string | null) ?? null,
    declinedReason: (row.declined_reason as string | null) ?? null,
    lines: items.rows,
  }
}

/** One product, one line: the table's UNIQUE is the final word; this names the offender. */
function assertNoDupeProducts(lines: { productId: string }[]): void {
  const seen = new Set<string>()
  for (const line of lines) {
    if (seen.has(line.productId)) {
      throw new ApiError('VALIDATION_ERROR', 'One product can hold only one line on a quote. Combine the quantities.')
    }
    seen.add(line.productId)
  }
}

/** The counter's pricing, in miniature: same unit snapshot, same catalogue read. */
const PRICED_LINES = `
  SELECT i.product_id,
         i.quantity,
         i.unit_id,
         u.name AS unit_name,
         COALESCE(pu.fraction, 1) AS fraction,
         bu.name AS base_unit_name,
         round(p.price * COALESCE(pu.fraction, 1), 2) AS unit_price,
         i.discount AS line_discount,
         round(i.quantity * p.price * COALESCE(pu.fraction, 1) - i.discount, 2) AS line_total
    FROM (SELECT * FROM unnest($1::uuid[], $2::numeric[], $3::uuid[], $4::numeric[])
            AS t(product_id, quantity, unit_id, discount)) i
    JOIN products p ON p.id = i.product_id AND p.status = 'active' AND p.archived_at IS NULL AND p.saleable
    LEFT JOIN product_units pu ON pu.product_id = p.id AND pu.unit_id = i.unit_id
    LEFT JOIN units bu ON bu.id = p.unit_id
    LEFT JOIN units u  ON u.id = COALESCE(i.unit_id, p.unit_id)`

const DEFAULT_VALIDITY_DAYS = 14

/**
 * Issue the paper. Prices are the server's, read from the catalogue in SQL; the request
 * cannot express one. One transaction: a quote is born complete with its lines, or not at
 * all — a header without lines is a total no document supports.
 */
export async function createQuotation(principal: Principal, input: QuotationCreateInput): Promise<Quotation> {
  const today = localDay()
  const validUntil = input.validUntil ?? plusDays(today, DEFAULT_VALIDITY_DAYS)
  if (validUntil < today) {
    throw new ApiError(
      'VALIDATION_ERROR',
      `That quote would already be expired — validity ${validUntil} is before today (${today}).`,
    )
  }
  assertNoDupeProducts(input.lines)

  if (input.customerId) {
    const customer = await query<{ id: string }>(`SELECT id FROM customers WHERE id = $1`, [input.customerId])
    if (!customer.rows[0]) throw new ApiError('VALIDATION_ERROR', 'That customer does not exist.')
  }

  // The quote's tax follows the shared VAT master; a typed percentage is not an input.
  const vat = await query<{ id: string; rate: string }>(
    `SELECT id, rate::text FROM vat_types WHERE kind IN ('sale', 'both') ORDER BY created_at LIMIT 1`,
  )
  if (!vat.rows[0]) {
    throw new ApiError('CONFLICT', 'There is no VAT type to quote under. Add one in Settings first.')
  }

  const quoteId = await withTransaction(async (client) => {
    const priced = await client.query<{
      product_id: string
      quantity: string
      unit_id: string | null
      unit_name: string | null
      fraction: string
      base_unit_name: string | null
      unit_price: string
      line_discount: string
      line_total: string
    }>(PRICED_LINES, [
      input.lines.map((line) => line.productId),
      input.lines.map((line) => line.quantity),
      input.lines.map((line) => line.unitId ?? null),
      input.lines.map((line) => line.discount ?? 0),
    ])
    if (priced.rowCount !== input.lines.length) {
      const priced$ = new Set(priced.rows.map((row) => row.product_id))
      const bad = input.lines.find((line) => !priced$.has(line.productId))
      throw new ApiError(
        'VALIDATION_ERROR',
        `“${bad?.productId.slice(0, 8) ?? '?'}…” cannot be quoted: it is not an active, saleable product on this branch.`,
      )
    }

    const minted = await client.query<{ n: string }>(`SELECT nextval('quotation_number_seq')::text AS n`)
    const quoteNo = `QT-${minted.rows[0].n.padStart(6, '0')}`

    const head = await client.query<{ id: string }>(
      `INSERT INTO quotations (quote_no, branch_id, customer_id, staff_id, total, valid_until,
                              subtotal, discount, tax, vat_type_id, vat_rate, tax_inclusive, note)
       VALUES ($1, $2, $3::uuid, $4, 0, $5::date, 0, 0, 0, $6, $7::numeric, true, $8)
       RETURNING id`,
      [
        quoteNo,
        principal.branchId,
        input.customerId ?? null,
        principal.staffId,
        validUntil,
        vat.rows[0].id,
        vat.rows[0].rate,
        input.note ?? null,
      ],
    )
    const id = head.rows[0]?.id
    if (!id) throw new ApiError('INTERNAL', 'The quote was not written. Nothing was changed.')

    await client.query(
      `INSERT INTO quotation_items (quote_id, product_id, quantity, unit_id, unit_name, fraction,
                                    base_unit_name, unit_price, discount, line_total)
       SELECT $1, t.* FROM unnest($2::uuid[], $3::numeric[], $4::uuid[], $5::text[], $6::numeric[],
                                   $7::text[], $8::numeric[], $9::numeric[], $10::numeric[])
            AS t(product_id, quantity, unit_id, unit_name, fraction, base_unit_name, unit_price, discount, line_total)`,
      [
        id,
        ...[
          'product_id',
          'quantity',
          'unit_id',
          'unit_name',
          'fraction',
          'base_unit_name',
          'unit_price',
          'line_discount',
          'line_total',
        ].map((key) => priced.rows.map((row) => (row as Record<string, unknown>)[key] ?? null)),
      ],
    )

    // Totals from the rows that were actually written — the lines, not a second arithmetic.
    await client.query(
      `UPDATE quotations q
          SET subtotal = round(s.gross, 2),
              discount = s.discounts,
              tax      = CASE WHEN q.tax_inclusive
                              THEN round(s.net - s.net / (1 + q.vat_rate / 100), 2)
                              ELSE round(s.net * q.vat_rate / 100, 2) END,
              total    = CASE WHEN q.tax_inclusive THEN s.net ELSE round(s.net + round(s.net * q.vat_rate / 100, 2), 2) END,
              updated_at = now()
         FROM (SELECT round(sum(line_total + discount), 2) AS gross,
                      round(sum(discount), 2)              AS discounts,
                      round(sum(line_total), 2)            AS net
                 FROM quotation_items WHERE quote_id = $1) s
        WHERE q.id = $1`,
      [id],
    )

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'quotation.created',
      target: `quotation:${id}`,
      metadata: { quote_no: quoteNo, valid_until: validUntil, vat_type_id: vat.rows[0].id },
    })
    return id
  })

  return getQuotation(principal, quoteId)
}

/** Decline is not delete: the paper existed and says who closed it and why. */
export async function declineQuotation(
  principal: Principal,
  id: string,
  input: QuotationDeclineInput,
): Promise<Quotation> {
  await withTransaction(async (client) => {
    const updated = await client.query<{ id: string }>(
      `UPDATE quotations SET status = 'declined', declined_reason = $3, updated_at = now()
        WHERE id = $1 AND branch_id = $2 AND status = 'open'
        RETURNING id`,
      [id, principal.branchId, input.reason],
    )
    if (!updated.rows[0]) {
      const now = await client.query<{ status: string }>(
        `SELECT status FROM quotations WHERE id = $1 AND branch_id = $2`,
        [id, principal.branchId],
      )
      if (!now.rows[0]) throw new ApiError('NOT_FOUND', 'That quotation is not at this branch.')
      throw new ApiError('CONFLICT', `That quotation is already ${now.rows[0].status}; a closed quote does not change again.`)
    }
    await auditIn(client, {
      staffId: principal.staffId,
      action: 'quotation.declined',
      target: `quotation:${id}`,
      metadata: { reason: input.reason },
    })
  })
  return getQuotation(principal, id)
}

export type ConvertOutcome = { quotation: Quotation; receipt: Awaited<ReturnType<typeof createSaleWithin>> }

/**
 * The promise becomes money: lock the open quote, ring the sale from its stored lines on
 * the same transaction, mark the quote converted inside the same lock. Conversion needs
 * `sales.create` — you cannot sell through a till you could not sell at.
 */
export async function convertQuotation(
  principal: Principal,
  id: string,
  input: QuotationConvertInput,
  idempotencyKey: string,
): Promise<ConvertOutcome> {
  if (!listAllows(principal.permissions, PERMISSION.salesCreate)) {
    throw ApiError.forbidden(PERMISSION.salesCreate, await rolesHolding(PERMISSION.salesCreate))
  }

  const receipt = await withTransaction(async (client) => {
    const quote = await client.query<{
      id: string
      status: string
      valid_until: Date | null
      customer_id: string | null
    }>(
      `SELECT id, status, valid_until, customer_id FROM quotations WHERE id = $1 AND branch_id = $2 FOR UPDATE`,
      [id, principal.branchId],
    )
    const row = quote.rows[0]
    if (!row) throw new ApiError('NOT_FOUND', 'That quotation is not at this branch.')
    if (row.status !== 'open') {
      throw new ApiError('CONFLICT', `That quotation is ${row.status}; only an open quote can be sold.`)
    }
    const today = localDay()
    if (row.valid_until && isoDay(row.valid_until) < today) {
      throw new ApiError(
        'CONFLICT',
        `That quote expired on ${isoDay(row.valid_until)}. Re-issue it at today's prices rather than selling an expired promise.`,
      )
    }

    const items = await client.query<{ product_id: string; quantity: string; unit_id: string | null; discount: string }>(
      `SELECT product_id, quantity::text, unit_id, discount::text
         FROM quotation_items WHERE quote_id = $1 ORDER BY product_id`,
      [id],
    )
    if (items.rowCount === 0) throw new ApiError('CONFLICT', 'That quotation has no lines to sell.')

    const saleInput: CreateSaleInput = {
      terminalId: input.terminalId,
      ...(input.registerId ? { registerId: input.registerId } : {}),
      ...(row.customer_id ? { customerId: row.customer_id } : {}),
      lines: items.rows.map((line) => ({
        productId: line.product_id,
        quantity: Number(line.quantity),
        ...(line.unit_id ? { unitId: line.unit_id } : {}),
        discount: Number(line.discount) || 0,
      })),
      payments: input.payments.map((payment) => ({
        method: payment.method,
        amount: Number(payment.amount),
        ...(payment.reference ? { reference: payment.reference } : {}),
        ...(payment.giftCardId ? { giftCardId: payment.giftCardId } : {}),
      })),
    }
    const sale = await createSaleWithin(client, principal, saleInput, idempotencyKey)

    const linked = await client.query(
      `UPDATE quotations
          SET status = 'converted', converted_sale_id = $3, converted_at = now(),
              updated_at = now(), idempotency_convert_key = $4
        WHERE id = $1 AND branch_id = $2 AND status = 'open'
        RETURNING id`,
      [id, principal.branchId, sale.id, idempotencyKey],
    )
    if (!linked.rows[0]) {
      // Unreachable while the FOR UPDATE holds; a belt for whoever edits this next.
      throw new ApiError('CONFLICT', 'That quotation changed while the sale was being written. Nothing was committed.')
    }

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'quotation.converted',
      target: `quotation:${id}`,
      metadata: { receipt_no: sale.receiptNo, receipt_total: sale.total },
    })
    return sale
  })

  return { quotation: await getQuotation(principal, id), receipt }
}

function plusDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00`)
  d.setDate(d.getDate() + n)
  return isoDay(d)
}
