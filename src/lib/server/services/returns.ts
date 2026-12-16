import 'server-only'

import { query, withTransaction } from '../db/pool'
import { localDay } from '@/lib/dates'
import { ApiError } from '../http/errors'
import { posAuditIn } from '../audit'
import type { Principal } from '../security/session'
import type { SaleReturnInput } from '../contracts/returns'

/**
 * Returning goods against a receipt, on the baseline's `sale_returns` / `sale_return_lines`.
 *
 * WHAT THE CALLER DOES NOT SEND
 *   No amount. The refund is computed here from the stored `sale_items` row: the line's value net
 *   of its own line discount, scaled by how much of the line came back. A return form that let the
 *   cashier type a refund figure is a till where the refund can exceed what was paid.
 *
 *   The sale-level discount and the tax are deliberately NOT refunded pro rata. A shop that wants
 *   that policy changes one expression below (`refund`), and the reason it is not done by default is
 *   that it changes what a partial return costs the shop — that is the owner's arithmetic to pick,
 *   not a side effect of an endpoint.
 *
 * WHERE THE MONEY GOES
 *   Back along the tenders of the original sale, first tender first, allocated in SQL so no JS
 *   float touches it. A gift-card part goes back onto *that card* through the gift ledger, which is
 *   why `gift_card_entries.sale_return_id` exists. A cash part needs an open drawer on the till that
 *   sold it — there is nowhere else for a banknote to leave from, and pretending otherwise is how a
 *   shift stops balancing. A card part is recorded and named in the response as something to settle
 *   on the card machine, because this application does not talk to one.
 *
 * ONE TRANSACTION, ONE LOCK
 *   The sale row is locked first, which is what makes the `return_no` counter and the
 *   "no more than what is returnable" check safe under two tills returning the same receipt at once.
 */

const LOCK_SALE = `
  SELECT id, receipt_no, status, branch_id, terminal_id, total::text AS total
    FROM sales
   WHERE id = $1 AND branch_id = $2
     FOR UPDATE`

const COMPUTE_LINES = `
  WITH q AS (
    SELECT * FROM unnest($2::uuid[], $3::numeric[]) AS t(sale_item_id, quantity)
  ),
  rated AS (
    SELECT si.id,
           si.product_id,
           p.name,
           q.quantity AS requested,
           si.quantity AS sold,
           COALESCE(ret.returned, 0) AS returned,
           round(si.line_total * (q.quantity / si.quantity), 2) AS refund,
           round(si.quantity_base * (q.quantity / si.quantity), 3) AS base_quantity
      FROM q
      JOIN sale_items si ON si.id = q.sale_item_id AND si.sale_id = $1
      JOIN products p ON p.id = si.product_id
      LEFT JOIN LATERAL (
        SELECT sum(srl.quantity) AS returned
          FROM sale_return_lines srl
         WHERE srl.sale_item_id = si.id
      ) ret ON TRUE
  )
  SELECT id AS "saleItemId",
         product_id AS "productId",
         name,
         sold::text AS "soldQuantity",
         returned::text AS "alreadyReturned",
         requested::text AS "quantity",
         refund::text AS refund,
         base_quantity::text AS "baseQuantity",
         -- What may still come back is what was sold minus what already did. The database does the
         -- subtraction; the service only reads the resulting flag.
         (requested > sold - returned) AS over,
         sum(refund) OVER ()::text AS "totalRefund"
    FROM rated
   ORDER BY name, id`

const ALLOCATE = `
  WITH p AS (
    SELECT id,
           method::text AS method,
           amount,
           gift_card_id,
           (method = 'cash')::int AS cash_last,
           COALESCE(sum(amount) OVER (
             ORDER BY (method = 'cash')::int, method, id
             ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
           ), 0) AS before_total
      FROM sale_payments
     WHERE sale_id = $1
  )
  SELECT id AS "paymentId",
         method,
         gift_card_id AS "giftCardId",
         GREATEST(0, LEAST(amount, $2::numeric - before_total))::text AS portion,
         -- Compared as a flag rather than by matching the text of a decimal, which would depend on
         -- the column's scale rendering exactly '0.00'.
         (GREATEST(0, LEAST(amount, $2::numeric - before_total)) > 0) AS applies
     FROM p
    ORDER BY cash_last, method, id`

/**
 * WHY THE REFUND IS ALLOCATED IN THIS ORDER
 *
 * `sale_payments` records how much came in on each tender and nothing else: every row of a sale is
 * written by one statement, so they share a single `now()`, and their ids are random uuids. Ordering
 * by (created_at, id) — which is what a first reading of "in the order they were paid" suggests —
 * therefore settles a refund in an order that is not merely undocumented but re-rolled on every
 * query. The suite caught it: the same mixed card-plus-cash receipt credited the whole refund to the
 * drawer on one run and to the card on another, which on a real card is a liability that does not
 * reverse.
 *
 * So the rule here is one that is both deterministic and defensible at a counter: value goes back to
 * the instruments the customer holds before it goes out of the drawer. Non-cash first (ordered by
 * method, then by the row's own stable id), cash last. Two refunds of the same receipt always
 * produce the same settlement, and the notes stay in the till where they can be counted.
 *
 * The literal tender order — "the card was tapped after the banknote, so reverse it first" — is not
 * a fact this database stores. Making that the rule means a column on `sale_payments` written in
 * request order, which is a schema decision and not something to infer from a uuid.
 */

const OPEN_REGISTER = `
  SELECT id FROM registers
   WHERE terminal_id = $1 AND branch_id = $2 AND status = 'open'
   LIMIT 1`

/** The period a refund is being dated into. Same rule and same wording as a sale. */
const OPEN_PERIOD = `
  SELECT status, ends_on FROM accounting_periods
   WHERE (branch_id = $1 OR branch_id IS NULL)
     AND $2::date >= starts_on AND $2::date <= ends_on
   ORDER BY branch_id NULLS LAST`

const INSERT_RETURN = `
  WITH ins AS (
    INSERT INTO sale_returns (sale_id, return_no, staff_id, amount, reason, restocked, returned_on)
    VALUES ($1, $2, $3, $4::numeric, $5, $6, $12::date)
    RETURNING id, return_no, created_at
  ),
  lines AS (
    INSERT INTO sale_return_lines (return_id, sale_item_id, quantity)
    SELECT ins.id, q.sale_item_id, q.quantity
      FROM ins, unnest($7::uuid[], $8::numeric[]) AS q(sale_item_id, quantity)
    RETURNING 1
  ),
  -- Grouped first, on purpose. Joining the raw line list to stock_levels would put the same target
  -- row on the UPDATE twice, and an UPDATE applies once per target row with whichever joined row it
  -- picks — so two lines of the same item would restock one of them and leave the ledger agreeing
  -- with neither. One row per product here means one movement per product, both sides agreeing.
  restocked AS (
    UPDATE stock_levels sl
       SET on_hand = sl.on_hand + q.base
      FROM (
            SELECT product_id, sum(base) AS base
              FROM unnest($9::uuid[], $10::numeric[]) AS t(product_id, base)
             GROUP BY product_id
           ) q
     WHERE $6 AND sl.product_id = q.product_id AND sl.branch_id = $11::uuid
      RETURNING sl.product_id, q.base
  ),
  moves AS (
    INSERT INTO stock_movements (product_id, branch_id, quantity, type, reference, note, staff_id)
    SELECT r.product_id, $11::uuid, r.base, 'return', ins.return_no, $5, $3
      FROM restocked r, ins
     WHERE $6
    RETURNING 1
  )
  -- Exactly one row, whatever restocked said. This statement used to END with the movements insert
  -- and read its RETURNING, so a damaged item refunded without going back on the shelf — WHERE false,
  -- no rows — came back holding nothing that identified the return, and the caller faulted reading a
  -- missing row where it should have printed a receipt. The movements count travels with the row,
  -- which is also what lets the caller notice a product with no stock record at this branch rather
  -- than quietly refunding value that restocked nothing.
  SELECT ins.id, ins.return_no, ins.created_at, (SELECT count(*) FROM moves)::int AS movements
    FROM ins`

const CREDIT_CARD = `
  UPDATE gift_cards
     SET balance = balance + $2::numeric
   WHERE id = $1
  RETURNING balance::text AS balance`

const ENTRY_FOR_CARD = `
  INSERT INTO gift_card_entries (card_id, kind, amount, balance_after, sale_id, sale_return_id, actor_id, actor_name, reason)
  VALUES ($1, 'reversal', $2::numeric, $3::numeric, $4, $5, $6, $7, $8)`

const OUT_OF_DRAWER = `
  INSERT INTO cash_movements (register_id, kind, amount, note, staff_id)
  VALUES ($1, 'out', $2::numeric, $3, $4)
  RETURNING id`

const READ_RETURN = `
  SELECT sr.id, sr.return_no, sr.amount::text AS amount, sr.reason, sr.restocked, sr.created_at,
         to_char(sr.returned_on, 'YYYY-MM-DD') AS returned_on,
         s.receipt_no,
         COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
                      'saleItemId', srl.sale_item_id,
                      'name', p.name,
                      'quantity', srl.quantity::text,
                      'refund', round(si.line_total * (srl.quantity / si.quantity), 2)::text)
                     ORDER BY p.name)
             FROM sale_return_lines srl
             JOIN sale_items si ON si.id = srl.sale_item_id
             JOIN products p ON p.id = si.product_id
            WHERE srl.return_id = sr.id
         ), '[]'::jsonb) AS lines
    FROM sale_returns sr
    JOIN sales s ON s.id = sr.sale_id
   WHERE sr.id = $1`

const RETURNABLE = `
  SELECT si.id AS "saleItemId",
         p.name,
         p.sku,
         si.unit_name AS "unitName",
         si.quantity::text AS "quantity",
         si.unit_price::text AS "unitPrice",
         si.discount::text AS discount,
         si.line_total::text AS "lineTotal",
         COALESCE(ret.returned, 0)::text AS returned,
         (si.quantity - COALESCE(ret.returned, 0))::text AS returnable
    FROM sale_items si
    JOIN products p ON p.id = si.product_id
    LEFT JOIN LATERAL (
      SELECT sum(srl.quantity) AS returned
        FROM sale_return_lines srl
       WHERE srl.sale_item_id = si.id
    ) ret ON TRUE
   WHERE si.sale_id = $1
     AND EXISTS (SELECT 1 FROM sales s WHERE s.id = $1 AND s.branch_id = $2)
   ORDER BY p.name, si.id`

const RETURNS_OF_SALE = `
  SELECT sr.id, sr.return_no AS "returnNo", sr.amount::text AS amount, sr.reason,
         sr.restocked, sr.created_at, st.name AS "staffName"
    FROM sale_returns sr
    LEFT JOIN staff st ON st.id = sr.staff_id
   WHERE sr.sale_id = $1
     AND EXISTS (SELECT 1 FROM sales s WHERE s.id = $1 AND s.branch_id = $2)
   ORDER BY sr.created_at, sr.id`

/**
 * What a receipt still owes back, and what has already come back.
 *
 * The till needs both on one screen: the returnable figure is what stops a cashier offering a
 * quantity that no longer exists, and the list of past returns is what stops a second refund for
 * the same item being an accident rather than a known transaction.
 */
export type ReturnableLine = {
  saleItemId: string
  name: string
  sku: string | null
  unitName: string
  quantity: string
  unitPrice: string
  discount: string
  lineTotal: string
  returned: string
  returnable: string
}

export type ReturnSummary = {
  id: string
  returnNo: string
  amount: string
  reason: string | null
  restocked: boolean
  createdAt: string
  staffName: string | null
}

export async function readReturnable(
  principal: Principal,
  saleId: string,
): Promise<{ lines: ReturnableLine[]; returns: ReturnSummary[] }> {
  const lines = await query<ReturnableLine>(RETURNABLE, [saleId, principal.branchId])
  if (!lines.rowCount) throw new ApiError('NOT_FOUND', 'That receipt is not at this branch.')

  const history = await query<ReturnSummary & { created_at: Date }>(RETURNS_OF_SALE, [saleId, principal.branchId])
  return {
    lines: lines.rows,
    returns: history.rows.map((row) => ({
      id: row.id,
      returnNo: row.returnNo,
      amount: row.amount,
      reason: row.reason,
      restocked: row.restocked,
      createdAt: row.created_at.toISOString(),
      staffName: row.staffName,
    })),
  }
}

export type ReturnSettlement = { method: string; amount: string; where: 'drawer' | 'gift_card' | 'outside_till' }

export type SaleReturn = {
  id: string
  returnNo: string
  saleId: string
  receiptNo: string
  amount: string
  reason: string
  restocked: boolean
  createdAt: string
  /** The trading day this refund belongs to. Not derived from createdAt: see the note in createSaleReturn. */
  returnedOn: string
  lines: unknown[]
  settlement: ReturnSettlement[]
}

export async function createSaleReturn(
  principal: Principal,
  saleId: string,
  input: SaleReturnInput,
): Promise<SaleReturn> {
  const itemIds = input.lines.map((line) => line.saleItemId)
  const quantities = input.lines.map((line) => line.quantity)

  return withTransaction(async (client) => {
    const saleResult = await client.query<{
      id: string
      receipt_no: string
      status: string
      branch_id: string
      terminal_id: string | null
      total: string
    }>(LOCK_SALE, [saleId, principal.branchId])
    const sale = saleResult.rows[0]
    if (!sale) throw new ApiError('NOT_FOUND', 'That receipt is not at this branch.')
    if (sale.status !== 'completed') {
      throw new ApiError('CONFLICT', 'A voided or unfinished sale cannot be returned against.')
    }

    // `returned_on` is a NOT NULL business date on the baseline table, and it is the axis a trading
    // day is reported on: a refund belongs to the day the goods came back, which is not the same
    // fact as `created_at` once anything is keyed in after midnight or offline. Like `sales.sale_on`
    // it is the shop's clock, so the day is taken from `localDay()` rather than a database default.
    //
    // `backdated_by` and `backdate_reason` on the same table stay null, deliberately: this endpoint
    // does not accept a date. Backdating a refund is the same decision as backdating a sale — a
    // permission, a reason, a name — and it will arrive as that decision rather than as a field
    // nobody asked for. What is enforced here is the part that needs no new authority: today has to
    // be inside a period that is still open, or the refund would be written into a closed book.
    const returnedOn = localDay()
    const period = await client.query<{ status: string; ends_on: Date }>(OPEN_PERIOD, [
      principal.branchId,
      returnedOn,
    ])
    if (period.rowCount === 0) {
      throw new ApiError('VALIDATION_ERROR', 'No accounting period covers today. Open it first.')
    }
    if (period.rows[0].status !== 'open') {
      throw ApiError.periodClosed(localDay(period.rows[0].ends_on))
    }

    const rated = await client.query<{
      saleItemId: string
      productId: string
      name: string
      soldQuantity: string
      alreadyReturned: string
      quantity: string
      refund: string
      baseQuantity: string
      over: boolean
      totalRefund: string
    }>(COMPUTE_LINES, [saleId, itemIds, quantities])

    if (rated.rowCount !== itemIds.length) {
      throw new ApiError('VALIDATION_ERROR', 'One of those lines is not on that receipt.')
    }
    const tooMany = rated.rows.find((row) => row.over)
    if (tooMany) {
      const back = Number(tooMany.soldQuantity) - Number(tooMany.alreadyReturned)
      throw new ApiError(
        'CONFLICT',
        `Only ${back} of ${tooMany.name} can be returned — that is what is left of the line after past returns.`,
      )
    }

    const totalRefund = rated.rows[0]?.totalRefund ?? '0.00'

    const tenders = await client.query<{
      paymentId: string
      method: string
      giftCardId: string | null
      portion: string
      applies: boolean
    }>(ALLOCATE, [saleId, totalRefund])

    // Checked before anything is written: a refund that includes cash has to leave a drawer that
    // exists, and finding that out after the return row is in is worse than refusing now.
    const cashPortion = tenders.rows.find((row) => row.method === 'cash' && row.applies)
    let registerId: string | null = null
    if (cashPortion) {
      if (!sale.terminal_id) {
        throw new ApiError('CONFLICT', 'That sale has no till, so there is no drawer to refund cash from.')
      }
      const open = await client.query<{ id: string }>(OPEN_REGISTER, [sale.terminal_id, principal.branchId])
      if (!open.rows[0]) {
        throw new ApiError(
          'CONFLICT',
          'No shift is open on the till that took this money. Open one to hand the cash back, or refund the value another way.',
        )
      }
      registerId = open.rows[0].id
    }

    // One row per returned line here; the SQL groups them by product, so a return of the same item
    // from two lines is one movement. The addition happens in Postgres, where the column is a
    // numeric — not in a JS float, where 0.1 + 0.2 is a stock count that will not reconcile.
    const stockProducts = rated.rows.map((row) => row.productId)
    const stockBases = rated.rows.map((row) => row.baseQuantity)

    const numberRow = await client.query<{ n: number }>(
      `SELECT count(*)::int + 1 AS n FROM sale_returns WHERE sale_id = $1`,
      [saleId],
    )
    const returnNo = `${sale.receipt_no}-R${numberRow.rows[0].n}`

    const written = await client.query<{
      id: string
      return_no: string
      created_at: Date
      /** Stock movements this return actually wrote — see the note on INSERT_RETURN. */
      movements: number
    }>(INSERT_RETURN, [
      saleId,
      returnNo,
      principal.staffId,
      totalRefund,
      input.reason,
      input.restocked,
      itemIds,
      quantities,
      stockProducts,
      stockBases,
      principal.branchId,
      returnedOn,
    ])
    const record = written.rows[0]
    // Belt against a later edit giving this statement a tail that can return nothing: everything
    // below moves money on the strength of this row's id, so a missing row has to stop here as our
    // fault, in the envelope, rather than as a TypeError on a property of undefined.
    if (!record) {
      throw new ApiError('INTERNAL', 'The return was not written. Nothing was changed.')
    }

    // The receipt itself gains the fact that goods came back. Without this the status enum's
    // `part_returned` / `returned` are reachable by nobody: the sale list would advertise a
    // filter no row can ever satisfy, and a fully refunded receipt would keep reading as plain
    // `completed` to every screen and every audit sample. One row is decided here, in the same
    // transaction as the lines: the database compares sold against returned, and only a sale
    // still marked `completed` is moved — a later partial never downgrades a full return.
    await client.query(
      `UPDATE sales s
          SET status = CASE WHEN NOT EXISTS (
                SELECT 1 FROM sale_items si
                 WHERE si.sale_id = s.id
                   AND si.quantity > COALESCE(
                     (SELECT sum(srl.quantity) FROM sale_return_lines srl WHERE srl.sale_item_id = si.id),
                     0)
              ) THEN 'returned'::sale_status ELSE 'part_returned'::sale_status END
        WHERE s.id = $1 AND s.status = 'completed'`,
      [saleId],
    )

    // A product with no stock_levels row for this branch would be refunded and restocked nowhere,
    // silently. The movement count is the tell: one per distinct product, or the transaction stops.
    if (input.restocked) {
      const expected = new Set(stockProducts).size
      if (record.movements !== expected) {
        throw new ApiError(
          'CONFLICT',
          'One of those items has no stock record at this branch, so it cannot be put back on the shelf.',
        )
      }
    }

    const settlement: ReturnSettlement[] = []
    for (const tender of tenders.rows) {
      if (!tender.applies) continue
      if (tender.method === 'gift_card' && tender.giftCardId) {
        const credited = await client.query<{ balance: string }>(CREDIT_CARD, [tender.giftCardId, tender.portion])
        const balance = credited.rows[0]?.balance
        if (balance === undefined) {
          throw new ApiError('CONFLICT', 'The gift card from that sale no longer exists, so its value cannot be returned to it.')
        }
        await client.query(ENTRY_FOR_CARD, [
          tender.giftCardId,
          tender.portion,
          balance,
          saleId,
          record.id,
          principal.staffId,
          principal.name,
          `Return ${returnNo}`,
        ])
        settlement.push({ method: 'gift_card', amount: tender.portion, where: 'gift_card' })
        continue
      }
      if (tender.method === 'cash' && registerId) {
        await client.query(OUT_OF_DRAWER, [registerId, tender.portion, `Refund ${returnNo}`, principal.staffId])
        settlement.push({ method: 'cash', amount: tender.portion, where: 'drawer' })
        continue
      }
      settlement.push({ method: tender.method, amount: tender.portion, where: 'outside_till' })
    }

    await posAuditIn(client, {
      terminalId: sale.terminal_id,
      branchId: principal.branchId,
      kind: 'return',
      actorId: principal.staffId,
      actorName: principal.name,
      amount: totalRefund,
      reference: record.id,
      detail: `Return ${returnNo} against ${sale.receipt_no}: ${rated.rowCount} line(s), ${input.restocked ? 'restocked' : 'not restocked'}.`,
    })

    const read = await client.query<{
      id: string
      return_no: string
      amount: string
      reason: string
      restocked: boolean
      created_at: Date
      returned_on: string
      receipt_no: string
      lines: unknown[]
    }>(READ_RETURN, [record.id])
    const row = read.rows[0]

    return {
      id: row.id,
      returnNo: row.return_no,
      saleId,
      receiptNo: row.receipt_no,
      amount: row.amount,
      reason: row.reason ?? '',
      restocked: row.restocked,
      createdAt: row.created_at.toISOString(),
      returnedOn: row.returned_on,
      lines: Array.isArray(row.lines) ? row.lines : [],
      settlement,
    }
  })
}
