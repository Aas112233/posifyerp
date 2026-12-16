import 'server-only'

// Reading sales. The write half (create/void) lands here too; this file starts
// with the read because it is where two rules become visible.
//
// SCOPE IS DECIDED HERE, NOT IN THE CLIENT
//   A cashier may see their own sales; a manager may see the branch's. That is not
//   a filter someone passes — a `?mine=true` in the query string is a cashier
//   reading the whole branch by editing a checkbox. The predicate is built from the
//   principal's own grants and the branch on their session, so a request cannot ask
//   for a row set its caller is not entitled to.
//
// KEYSET, ALWAYS
//   `WHERE (created_at, id) < (cursor) ORDER BY created_at DESC, id DESC LIMIT n+1`
//   walks `sales_branch_created_idx`. `OFFSET 50000` is the same query as a full
//   scan with extra steps: two years of trading is ~650k sales, and the fifth page
//   of a receipt list must not cost more than the first. The `+1` row is how
//   `hasMore` is known without a `COUNT(*)` nobody asked for.
//
// THE TOTAL IS NEVER SUMMED HERE. A page of receipts answers "what happened", the
// daily rollups answer "how much", and conflating them is how a report endpoint
// ends up scanning history on every keypress.

import { z } from 'zod'
import { listAllows, PERMISSION } from '@/lib/permission-match'
import { query, withTransaction } from '../db/pool'
import { ApiError } from '../http/errors'
import { rolesHolding } from '../security/rbac'
import { auditIn, posAuditIn } from '../audit'
import { createSaleSchema, type UpdateSaleInput } from '../contracts/sales'
import { decodeCursor, encodeCursor, PAGE_SIZE, toCursorPage, type CursorPage } from '../http/envelope'
import type { Principal } from '../security/session'

export const listSalesSearchSchema = z.object({
  limit: z.coerce.number().int().min(1).max(PAGE_SIZE.max).default(PAGE_SIZE.default),
  cursor: z.string().max(2048).optional(),
  status: z.enum(['completed', 'voided', 'returned', 'part_returned', 'due']).optional(),
  /**
   * Exact receipt number. The returns picker starts from the paper in the customer's
   * hand, and `sales_receipt_no_key` (UNIQUE) is the index this walks — no ILIKE, no
   * partial scan: a receipt typed at a counter either exists or it does not.
   */
  receipt: z.string().trim().min(2).max(40).optional(),
})
export type ListSalesQuery = z.infer<typeof listSalesSearchSchema>

/** The cursor is a position in one specific ordering; anything else is a bad link. */
const salesCursorSchema = z.object({
  createdAt: z.string().min(10),
  id: z.string().uuid(),
})

export type SaleSummary = {
  id: string
  receiptNo: string
  /** `YYYY-MM-DD`. The trading day, not the instant it was keyed. */
  saleOn: string
  createdAt: string
  total: string
  status: string
  channel: string
  staffId: string | null
  staffName: string | null
  /** Whose sale it was, when a customer was attached. Null, not "Walk-in": the
   *  screen decides what an absent customer is called, because that is a label. */
  customerName: string | null
  /** Redundant while every read is branch-scoped from the session, and returned
   *  anyway because a receipt printed at the counter names its branch. */
  branchName: string | null
  itemCount: number
  /**
   * Distinct tender methods on this receipt — a split payment arrives as more than one.
   * Method names, never amounts: the amounts belong on the receipt itself, and a list
   * endpoint that carried them would be a second, weaker copy of the same money.
   */
  tenderMethods: string[]
}

type SaleRow = {
  id: string
  receipt_no: string
  /** Already `YYYY-MM-DD`; see the note on `to_char` in the query. */
  sale_on: string
  created_at: Date
  total: string
  status: string
  channel: string
  staff_id: string | null
  staff_name: string | null
  customer_name: string | null
  branch_name: string | null
  /** bigint → string from the driver, converted where the DTO is built. */
  item_count: string
  tender_methods: string[] | null
}

/**
 * True when the caller may see the whole branch's sales. Without it they see their
 * own, and without either they get a refusal that names who to ask.
 */
export function salesScope(principal: Principal): 'branch' | 'own' | 'none' {
  if (listAllows(principal.permissions, 'sales.view')) return 'branch'
  if (listAllows(principal.permissions, 'sales.view_own')) return 'own'
  return 'none'
}

export async function listSales(
  principal: Principal,
  params: ListSalesQuery,
): Promise<CursorPage<SaleSummary>> {
  const scope = salesScope(principal)
  if (scope === 'none') {
    throw ApiError.forbidden('sales.view', await rolesHolding('sales.view'))
  }

  // Branch is taken from the session row, never from the request. A body field
  // named `branchId` is an invitation to read the next shop's takings.
  const branchId = principal.branchId

  const cursor = params.cursor
    ? salesCursorSchema.parse(decodeCursor(params.cursor, salesCursorSchema))
    : null

  const limit = params.limit
  const rows = await query<SaleRow>(
    `SELECT s.id,
            s.receipt_no,
            -- Formatted in the database, not in JS. A date column has no zone, but
            -- the driver hands back a Date built at LOCAL midnight, and
            -- toISOString() on that in UTC+3 prints the previous day. A sale dated
            -- 2026-12-10 would read as 2026-12-09 on every screen — the class of
            -- bug this project treats as a legal defect, not a display bug.
            to_char(s.sale_on, 'YYYY-MM-DD') AS sale_on,
            s.created_at,
            s.total,
            s.status,
            s.channel,
             s.staff_id,
             st.name AS staff_name,
             -- Added for the receipts screen, which is the first screen to render real
             -- rows. Every one of these is a read of a fact the database already holds;
             -- none of them is derived in JavaScript, and the two aggregates ride the
             -- indexes 0006 added rather than scanning the line tables per row.
             c.name AS customer_name,
             b.name AS branch_name,
             COALESCE(li.item_count, 0) AS item_count,
             COALESCE(ty.methods, '{}') AS tender_methods
        FROM sales s
        LEFT JOIN staff st ON st.id = s.staff_id
        LEFT JOIN customers c ON c.id = s.customer_id
        LEFT JOIN branches b ON b.id = s.branch_id
        LEFT JOIN LATERAL (
          SELECT count(*) AS item_count FROM sale_items si WHERE si.sale_id = s.id
        ) li ON true
        LEFT JOIN LATERAL (
          SELECT array_agg(DISTINCT sp.method::text) AS methods
            FROM sale_payments sp WHERE sp.sale_id = s.id
        ) ty ON true
       WHERE s.branch_id = $1
        AND ($2::sale_status IS NULL OR s.status = $2::sale_status)
        AND ($3::uuid IS NULL OR s.staff_id = $3::uuid)
        AND ($4::timestamptz IS NULL OR (s.created_at, s.id) < ($4::timestamptz, $5::uuid))
        AND ($7::text IS NULL OR s.receipt_no = $7)
      ORDER BY s.created_at DESC, s.id DESC
      LIMIT $6`,
    [
      branchId,
      params.status ?? null,
      scope === 'own' ? principal.staffId : null,
      cursor?.createdAt ?? null,
      cursor?.id ?? null,
      limit + 1,
      params.receipt ?? null,
    ],
  )

  return toCursorPage(rows.rows.map(toSummary), limit, (row) =>
    encodeCursor({ createdAt: row.createdAt, id: row.id }),
  )
}

/**
 * Row → DTO, field by field. Money stays a STRING: `numeric(14,2)` arriving as a
 * JS number is how 0.1 + 0.2 gets into a receipt total, and the client that renders
 * a till already formats from a string.
 */
function toSummary(row: SaleRow): SaleSummary {
  return {
    id: row.id,
    receiptNo: row.receipt_no,
    saleOn: row.sale_on,
    createdAt: row.created_at.toISOString(),
    total: row.total,
    status: row.status,
    channel: row.channel,
    staffId: row.staff_id,
    staffName: row.staff_name,
    customerName: row.customer_name,
    branchName: row.branch_name,
    // `count()` is a bigint, and the driver hands bigints back as STRINGS so that a row count
    // above 2^53 cannot silently round. A line count on one receipt will never reach that, and
    // the screen does arithmetic-free rendering with it — but the conversion is written down
    // rather than assumed, because "the driver gave me a number" is exactly the sort of
    // statement this project has had to retract before.
    itemCount: Number(row.item_count),
    tenderMethods: row.tender_methods ?? [],
  }
}


// ---------------------------------------------------------------------------
// Creating a sale — one business event, one transaction
// ---------------------------------------------------------------------------

/**
 * PRICING IS NOT INPUT.
 * The client sends product ids and quantities. Every price, fraction, line total,
 * subtotal, tax and order total in this statement is read out of `products`,
 * `product_units` and the terminal's own VAT configuration. That is why the whole
 * computation lives in one SQL statement rather than in JavaScript: the alternative
 * is to pull prices across the wire, multiply them in floating point, and send a
 * number back to be stored in a `numeric(14,2)` column — which is how a till ends up
 * two halalas short on a carton of 24 and no one can say why.
 *
 * THE STOCK GUARD IS THE UPDATE ITSELF.
 * `UPDATE stock_levels … WHERE on_hand >= quantity` reserves atomically. A separate
 * "check there is enough, then deduct" is a race that oversells the moment two
 * counters scan the last unit, and the receipt number is already allocated by then,
 * so the damage is permanent. Any line that fails the guard appears in `shortage` and
 * the transaction is aborted before anything is visible.
 *
 * THE DRAWER HAS ONE WRITE PER CASH SALE, AND IT IS NOT `cash_movements`.
 * `v_pos_drawer` computes expected cash as float + `registers.cash_sales` +
 * Σ(in) − Σ(out). Recording a sale in BOTH `cash_sales` and `cash_movements` would
 * count the same note twice and the drawer would appear to be short by its own takings
 * at close. So a sale touches `cash_sales`, and `cash_movements` stays what it is: the
 * float, the payout, the bank run.
 */
export type CreateSaleInput = z.infer<typeof createSaleSchema>

export type SaleReceipt = {
  id: string
  receiptNo: string
  saleOn: string
  subtotal: string
  discount: string
  tax: string
  total: string
  payments: { method: string; amount: string; giftCardId: string | null }[]
}

/** Currency comparisons happen in integer minor units, never with float `===`. */
function toCents(value: string | number): number {
  return Math.round(Number(value) * 100)
}

/**
 * VOID IS NOT DELETE, AND THIS STATEMENT IS WHY THE DISTINCTION EXISTS.
 *
 * Deleting a sale would erase the only record that the money was ever taken, which
 * leaves the day unexplainable: the drawer counted cash that no document accounts for,
 * and the stock report shows units that nobody moved. So the sale row stays, keeps its
 * receipt number, and gains a status plus a name and a reason — and everything the sale
 * did is put back as its own positive entry.
 *
 * Read it as an inverse of the create statement, line for line:
 *   * stock returns by `quantity_base`, the same generated base-unit figure that was
 *     taken out — not by the sold quantity, which is the carton-vs-24-pieces trap in
 *     reverse;
 *   * a movement of type `return` is written per line, so the shelf history reads
 *     "out on the sale, back on the void" rather than showing nothing;
 *   * only the CASH tender touches the drawer, and it decrements `cash_sales`, the same
 *     single counter the sale incremented — never also a `cash_movements` row, which
 *     `v_pos_drawer` would add a second time;
 *   * the receipt number is never reused or rewritten. `sales_receipt_no_key` is global
 *     and unique, and a voided document is a document that existed.
 *
 * The status guard sits in the UPDATE's own `WHERE status = 'completed'`, so two
 * simultaneous voids of one sale cannot both "succeed": the loser matches no row and
 * reports already-voided rather than reversing the money twice.
 */
const VOID_STATEMENT = `
  -- No shared "sale" CTE here. An earlier draft read the sale once through a CTE and
  -- let the sibling data-modifying CTEs use it; against the live database the stock
  -- and register CTEs then matched nothing while the status update succeeded, because
  -- sibling UPDATEs in one statement cannot see each other and the CTE got inlined into
  -- whichever consumer ran first. So each block carries its own completed-status guard
  -- against a plain snapshot read. Same rule everywhere, no invisible interplay — and
  -- block agrees, or none of them does.
  WITH restored AS (
    UPDATE stock_levels sl
       SET on_hand = sl.on_hand + si.quantity_base
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
     WHERE si.sale_id = $1
       AND s.status = 'completed'
       AND sl.product_id = si.product_id
       AND sl.branch_id = $4::uuid
     RETURNING sl.product_id, si.quantity_base
  ),
  movements AS (
    INSERT INTO stock_movements (product_id, branch_id, quantity, type, reference, note, staff_id)
    SELECT r.product_id, $4::uuid, r.quantity_base, 'return', $5, $3::text, $2
      FROM restored r
     RETURNING id
  ),
  -- The status guard is repeated here for a reason, and a regression test depends on it.
  -- An earlier version of this statement guarded the stock block and the status update but
  -- NOT the drawer, so a second void of an already-voided sale applied nothing to the
  -- sale row (correctly reporting already-voided) and still debited the register by the
  -- cash amount. The count check that catches the first case could not see the second:
  -- every visible number said "nothing happened" while the till was 36.00 short. A drawer
  -- that a refused operation can empty is the worst kind of bug in this file.
  cash AS (
    SELECT COALESCE(sum(sp.amount), 0) AS total
      FROM sale_payments sp
     WHERE sp.sale_id = $1
       AND sp.method = 'cash'
       AND EXISTS (SELECT 1 FROM sales s3 WHERE s3.id = $1 AND s3.status = 'completed')
  ),
  drawer AS (
    UPDATE registers r
       SET cash_sales = r.cash_sales - c.total
      FROM cash c
     WHERE r.id = $6::uuid
       AND c.total <> 0
     RETURNING r.id
  ),
  -- The card gets its value back as a positive entry of its own, which is what
  -- "void is not delete" means for a liability: the redemption stays in the history and
  -- the reversal stands beside it. The status guard is repeated here rather than shared,
  -- for the reason stated at the top of this statement.
  gift_back AS (
    UPDATE gift_cards gc
       SET balance = gc.balance + sp.amount
      FROM sale_payments sp
      JOIN sales s2 ON s2.id = sp.sale_id
     WHERE sp.sale_id = $1
       AND sp.method = 'gift_card'
       AND sp.gift_card_id = gc.id
       AND s2.status = 'completed'
     RETURNING gc.id AS card_id, sp.amount, gc.balance AS balance_after
  ),
  gift_ledger AS (
    INSERT INTO gift_card_entries (card_id, kind, amount, balance_after, sale_id, actor_id, actor_name, reason)
    SELECT g.card_id, 'sale_reversal', g.amount, g.balance_after, $1, $2, $7::text,
           'void of ' || $5 || ' reversed: ' || $3::text
      FROM gift_back g
     RETURNING id
  ),
  voided AS (
    UPDATE sales
       SET status = 'voided', voided_at = now(), voided_by = $2, void_reason = $3
     WHERE id = $1
       AND status = 'completed'
     RETURNING id, receipt_no, total
  )
  SELECT v.id, v.receipt_no, v.total,
         COALESCE((SELECT sum(quantity_base) FROM restored), 0)  AS units_restored,
         (SELECT count(*) FROM movements)                        AS movement_count,
         COALESCE((SELECT total FROM cash), 0)                   AS cash_reversed,
         (SELECT count(*) FROM drawer)                           AS drawer_touched,
         COALESCE((SELECT sum(amount) FROM gift_back), 0)        AS gift_reversed,
         (SELECT count(*) FROM gift_back)                        AS gift_cards_touched,
         (SELECT count(*) FROM gift_ledger)                      AS gift_entries,
         (SELECT count(*) FROM voided)                           AS applied
    FROM voided v`

export type VoidOutcome = {
  id: string
  receiptNo: string
  total: string
  unitsRestored: string
  cashReversed: string
  /** Money returned to gift cards. Separate from cash on purpose: the drawer never saw it. */
  giftReversed: string
  voidedAt: string
}

/**
 * @param reason Required, and stored on the sale. "Void is not delete" is only a
 *               control if the row says who and why; a void without a reason is an
 *               unattributable reversal of money, and the cashier cannot be found
 *               afterwards because there is nothing to read.
 */
export async function voidSale(
  principal: Principal,
  saleId: string,
  reason: string,
): Promise<VoidOutcome> {
  return withTransaction(async (client) => {
    const found = await client.query<{
      id: string
      receipt_no: string
      status: string
      total: string
      staff_id: string | null
      branch_id: string
      register_id: string | null
      created_at: Date
      void_window_minutes: string | null
      staff_name: string | null
    }>(
      `SELECT s.id, s.receipt_no, s.status, s.total, s.staff_id, s.branch_id, s.register_id,
              s.created_at, t.void_window_minutes, st.name AS staff_name
         FROM sales s
         LEFT JOIN pos_terminals t ON t.id = s.terminal_id
         LEFT JOIN staff st ON st.id = s.staff_id
        WHERE s.id = $1
          AND s.branch_id = $2
        -- Locks the document for the rest of this transaction. The lock is narrowed to
        -- the sales alias because the join reaches into pos_terminals and staff; locking
        -- those as well would let a void block an unrelated edit of the till settings.
        FOR UPDATE OF s`,
      [saleId, principal.branchId],
    )

    // Another branch's sale answers exactly like a sale that does not exist. A
    // different message would turn this endpoint into a way to ask whether an id is
    // somebody else's.
    if (found.rowCount === 0) throw new ApiError('NOT_FOUND', 'There is no sale with that reference.')
    const sale = found.rows[0]

    const mayVoidAny = listAllows(principal.permissions, PERMISSION.salesVoid)
    const mayVoidOwn = listAllows(principal.permissions, PERMISSION.salesVoidOwn) && sale.staff_id === principal.staffId
    if (!mayVoidAny && !mayVoidOwn) {
      throw ApiError.forbidden(PERMISSION.salesVoid, await rolesHolding(PERMISSION.salesVoid))
    }

    if (sale.status === 'voided') {
      throw new ApiError('ALREADY_VOIDED', `Receipt ${sale.receipt_no} was already voided. Nothing was changed.`)
    }
    if (sale.status !== 'completed') {
      throw new ApiError('CONFLICT', `A sale with status ${sale.status} cannot be voided here.`)
    }

    // Only the "own sale" grant is bounded by the till's window. An unbounded
    // own-void would let a cashier undo their own mistake at close, after the drawer
    // count that already accounted for it.
    if (!mayVoidAny) {
      const minutes = Number(sale.void_window_minutes ?? 0)
      const ageMs = new Date().getTime() - new Date(sale.created_at).getTime()
      if (minutes > 0 && ageMs > minutes * 60_000) {
        throw new ApiError(
          'CONFLICT',
          `Receipt ${sale.receipt_no} is outside the ${minutes}-minute void window. Ask a manager to void it.`,
        )
      }
    }

    const written = await client.query<{
      id: string
      receipt_no: string
      total: string
      units_restored: string
      movement_count: number
      cash_reversed: string
      drawer_touched: number
      gift_reversed: string
      gift_cards_touched: number
      gift_entries: number
      applied: number
    }>(VOID_STATEMENT, [
      saleId,
      principal.staffId,
      reason,
      sale.branch_id,
      sale.receipt_no,
      sale.register_id,
      // The ledger names a person, because a liability that moved with nobody
      // attached is indistinguishable from one that was taken.
      principal.name,
    ])

    const result = written.rows[0]
    // The guard lives in the UPDATE, so the honest signal is "nothing was applied",
    // not a status guess made before the write.
    if (!result || Number(result.applied) === 0) {
      throw new ApiError('ALREADY_VOIDED', 'That sale was just voided by someone else. Nothing was changed.')
    }

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'sale.voided',
      target: `sale:${sale.id}`,
      metadata: {
        receipt_no: sale.receipt_no,
        total: sale.total,
        reason,
        units_restored: result.units_restored,
        cash_reversed: result.cash_reversed,
        gift_reversed: result.gift_reversed,
        gift_entries: result.gift_entries,
        original_cashier: sale.staff_name,
      },
    })

    // The counter's own log: an amount and a name, because this is the row an auditor
    // samples when the shift does not balance.
    await posAuditIn(client, {
      terminalId: null,
      branchId: sale.branch_id,
      kind: 'void',
      actorId: principal.staffId,
      actorName: principal.name,
      amount: sale.total,
      reference: sale.receipt_no,
      detail: `${reason}${sale.staff_name ? ` · original cashier ${sale.staff_name}` : ''}`,
    })

    return {
      id: result.id,
      receiptNo: result.receipt_no,
      total: result.total,
      unitsRestored: result.units_restored,
      cashReversed: result.cash_reversed,
      giftReversed: result.gift_reversed,
      voidedAt: new Date().toISOString(),
    }
  })
}

/** Local calendar day as `YYYY-MM-DD`. Built by hand rather than by toLocaleDateString so it cannot depend on ICU data. */
function localDay(date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

const SALE_STATEMENT = `
  WITH input AS (
    SELECT (o ->> 'productId')::uuid      AS product_id,
           (o ->> 'quantity')::numeric    AS quantity,
           (o ->> 'unitId')::uuid         AS unit_id,
           COALESCE((o ->> 'discount')::numeric, 0) AS line_discount
      FROM jsonb_array_elements($2::jsonb) AS o
  ),
  -- Prices come from the catalogue and the pack ratio, never from the request.
  priced AS (
    SELECT i.product_id,
           i.quantity,
           i.unit_id,
           COALESCE(pu.fraction, 1)                            AS fraction,
           bu.name                                             AS base_unit_name,
           u.name                                              AS unit_name,
           -- Same expression the generated column on sale_items uses, so the figure
           -- taken off the shelf and the figure stored on the line cannot drift apart.
           round(i.quantity * COALESCE(pu.fraction, 1), 3)     AS quantity_base,
           round(p.price * COALESCE(pu.fraction, 1), 2)        AS unit_price,
           round(i.quantity * p.price * COALESCE(pu.fraction, 1), 2) AS gross_line,
           i.line_discount,
           round(i.quantity * p.price * COALESCE(pu.fraction, 1) - i.line_discount, 2) AS line_total,
           round(p.cost / NULLIF(COALESCE(pu.fraction, 1), 0), 4) AS base_unit_cost
      FROM input i
      JOIN products p ON p.id = i.product_id
      LEFT JOIN product_units pu ON pu.product_id = p.id AND pu.unit_id = i.unit_id
      LEFT JOIN units bu ON bu.id = p.unit_id
      LEFT JOIN units u  ON u.id = COALESCE(i.unit_id, p.unit_id)
     WHERE p.status = 'active'
       AND p.archived_at IS NULL
  ),
  -- Anything whose line cannot be priced is a bad id or an archived product.
  unpriced AS (
    SELECT count(*) AS n
      FROM input i
     WHERE NOT EXISTS (SELECT 1 FROM priced pr WHERE pr.product_id = i.product_id)
  ),
  money AS (
    SELECT round(COALESCE(sum(line_total), 0), 2)     AS goods,
           round(COALESCE(sum(line_discount), 0), 2)  AS discounts,
           COALESCE(count(*), 0)::int                 AS line_count
      FROM priced
  ),
  taxed AS (
    SELECT m.goods,
           m.discounts,
           m.line_count,
           -- Inclusive: the tax is the portion already inside the shelf price.
           CASE WHEN $6::boolean
                THEN round(m.goods * $5::numeric / (100 + $5::numeric), 2)
                ELSE round(m.goods * $5::numeric / 100, 2)
           END AS tax_amount
      FROM money m
  ),
  sale AS (
    INSERT INTO sales (receipt_no, branch_id, register_id, customer_id, staff_id, terminal_id,
                       channel, subtotal, discount, line_discount, tax, tax_rate, tax_inclusive,
                       vat_type_id, total, status, sale_on, idempotency_key)
    SELECT $3, $1, $4, $7::uuid, $8, $9::uuid, 'in_store',
           round(t.goods - t.tax_amount, 2),
           t.discounts, t.discounts, t.tax_amount, $5::numeric, $6::boolean, $10::uuid,
           round(t.goods, 2),
           'completed', $11::date, $12
      FROM taxed t
     RETURNING id, subtotal, discount, tax, total, receipt_no, sale_on
  ),
  items AS (
    -- quantity_base is deliberately absent: it is a GENERATED column,
    -- round(quantity * fraction, 3), in all four line tables. Writing it aborts the
    -- statement, and a second copy of the pack math could disagree with the
    -- database's own.
    INSERT INTO sale_items (sale_id, product_id, quantity, unit_id, unit_name, fraction,
                            base_unit_name, unit_price, discount, line_total, base_unit_cost)
    SELECT s.id, pr.product_id, pr.quantity, pr.unit_id, pr.unit_name, pr.fraction,
           pr.base_unit_name, pr.unit_price, pr.line_discount,
           pr.line_total, pr.base_unit_cost
      FROM sale s, priced pr
     RETURNING id
  ),
  -- The reserve IS the guard: no separate check-then-write, so two counters cannot
  -- both sell the last unit.
  -- Stock is held in BASE units, so the reserve must be in base units too.
  -- quantity_base is the generated round(quantity * fraction, 3): selling one carton
  -- of 24 takes 24 off the shelf, not 1. Deducting the sold quantity instead is
  -- invisible whenever the unit IS the base unit, because fraction 1 makes the two
  -- equal — which is precisely why it survives tests that only ring single pieces.
  deducted AS (
    UPDATE stock_levels sl
       SET on_hand = sl.on_hand - pr.quantity_base
      FROM priced pr
     WHERE sl.product_id = pr.product_id
       AND sl.branch_id = $1
       AND sl.on_hand >= pr.quantity_base
     RETURNING sl.product_id, pr.quantity_base, sl.on_hand
  ),
  movements AS (
    INSERT INTO stock_movements (product_id, branch_id, quantity, type, reference, note, staff_id)
    SELECT d.product_id, $1, -d.quantity_base, 'sale', $3, $13::text, $8
      FROM deducted d
     RETURNING id
  ),
  -- A gift card is money the shop was paid for earlier and still owes, so paying with
  -- one moves a liability rather than the drawer. The reserve IS the guard, exactly as
  -- with stock: "balance >= amount" is written into the UPDATE, so two tills cannot both spend the
  -- last of a card. No row back means the card is unknown, switched off or short, and the
  -- count check after this statement turns that into a refusal that unwinds the sale.
  spent AS (
    UPDATE gift_cards gc
       SET balance = gc.balance - t.amount
      FROM (
        SELECT (p ->> 'giftCardId')::uuid AS card_id, (p ->> 'amount')::numeric AS amount
          FROM jsonb_array_elements($14::jsonb) AS p
         WHERE p ->> 'method' = 'gift_card'
      ) t
     WHERE gc.id = t.card_id
       AND gc.active
       AND gc.balance >= t.amount
     RETURNING gc.id AS card_id, t.amount, gc.balance AS balance_after
  ),
  gift_ledger AS (
    -- The entry and the balance are written by the same statement, so the stored balance
    -- can never be described by a history that does not add up to it. The view
    -- v_gift_card_balance_drift is the check that keeps that promise; a row from it is a
    -- bug report, not a report.
    INSERT INTO gift_card_entries (card_id, kind, amount, balance_after, sale_id, actor_id, actor_name, reason)
    SELECT sp.card_id, 'redemption', -sp.amount, sp.balance_after, s.id, $8, $15::text, 'sale ' || $3
      FROM spent sp, sale s
     RETURNING id
  ),
  payments AS (
    INSERT INTO sale_payments (sale_id, method, amount, reference, paid_on, gift_card_id)
    SELECT s.id, (p ->> 'method')::payment_method, (p ->> 'amount')::numeric,
           NULLIF(p ->> 'reference', ''), $11::date, (p ->> 'giftCardId')::uuid
      FROM sale s, jsonb_array_elements($14::jsonb) AS p
     RETURNING method, amount, gift_card_id
  ),
  -- The drawer moves in this statement too, rather than in a follow-up write from
  -- JavaScript. It is part of the same business event, so it belongs to the same
  -- atomic unit; and a step that lives outside the statement is a step that can be
  -- forgotten by the next person who copies this query.
  cashed AS (
    SELECT COALESCE(sum((p ->> 'amount')::numeric), 0) AS total
      FROM jsonb_array_elements($14::jsonb) AS p
     WHERE p ->> 'method' = 'cash'
  ),
  drawer AS (
    UPDATE registers r
       SET cash_sales = r.cash_sales + c.total
      FROM cashed c
     WHERE r.id = $4::uuid
     RETURNING r.id
  ),
  shortage AS (
    SELECT (SELECT count(*) FROM priced) - (SELECT count(*) FROM deducted) AS missing_lines,
           (SELECT count(*) FROM priced)  - (SELECT count(*) FROM items)    AS unpriced_lines,
           (SELECT n FROM unpriced)                                        AS bad_product_lines
  )
  SELECT s.id, s.receipt_no, to_char(s.sale_on, 'YYYY-MM-DD') AS sale_on,
         s.subtotal, s.discount, s.tax, s.total,
         COALESCE((SELECT jsonb_agg(jsonb_build_object('method', p.method::text, 'amount', p.amount::text)) FROM payments p), '[]'::jsonb) AS tenders,
         sh.missing_lines, sh.unpriced_lines, sh.bad_product_lines,
         (SELECT count(*) FROM movements)  AS movement_count,
          (SELECT count(*) FROM payments)   AS payment_count,
          -- Read back rather than trusted from the request: a gift-card tender that found
          -- no card to spend produced no row here, and that difference is the refusal.
          (SELECT count(*) FROM spent)      AS gift_spent,
          (SELECT count(*) FROM payments WHERE gift_card_id IS NOT NULL) AS gift_payments,
          (SELECT count(*) FROM gift_ledger) AS gift_entries,
          (SELECT COALESCE(sum(amount), 0) FROM spent) AS gift_taken,
         (SELECT COALESCE(sum(amount), 0) FROM payments) AS paid,
         (SELECT COALESCE(total, 0) FROM cashed)         AS cash_taken,
         (SELECT count(*) FROM drawer)                   AS drawer_touched
    FROM sale s, shortage sh`

export async function createSale(
  principal: Principal,
  input: CreateSaleInput,
  idempotencyKey: string,
): Promise<SaleReceipt> {
  await assertSaleTiming(principal, input)
  return withTransaction((client) => saleBody(client, principal, input, idempotencyKey))
}

/**
 * The same write on a CALLER's transaction. `convertQuotation` needs it there: locking the
 * quote, moving the money and recording the link is one business event, and one business
 * event is one transaction — a convert that commits the sale and then fails to mark the
 * quote leaves paper that sells the same basket twice.
 */
export async function createSaleWithin(
  client: Parameters<typeof saleBody>[0],
  principal: Principal,
  input: CreateSaleInput,
  idempotencyKey: string,
): Promise<SaleReceipt> {
  await assertSaleTiming(principal, input)
  return saleBody(client, principal, input, idempotencyKey)
}

async function assertSaleTiming(principal: Principal, input: CreateSaleInput): Promise<void> {
  const today = localDay()
  const saleOn = input.saleOn ?? today
  if (saleOn > today) throw new ApiError('VALIDATION_ERROR', 'A sale cannot be dated in the future.')

  if (saleOn !== today && !listAllows(principal.permissions, PERMISSION.salesBackdate)) {
    throw ApiError.forbidden(PERMISSION.salesBackdate, await rolesHolding(PERMISSION.salesBackdate))
  }
}

async function saleBody(
  client: import('pg').PoolClient,
  principal: Principal,
  input: CreateSaleInput,
  idempotencyKey: string,
): Promise<SaleReceipt> {
  const today = localDay()
  const saleOn = input.saleOn ?? today
  {
    // --- the day must belong to an open period ---------------------------
    const period = await client.query<{ status: string; ends_on: Date }>(
      `SELECT status, ends_on FROM accounting_periods
        WHERE (branch_id = $1 OR branch_id IS NULL)
          AND $2::date >= starts_on AND $2::date <= ends_on
        ORDER BY branch_id NULLS LAST`,
      [principal.branchId, saleOn],
    )
    if (period.rowCount === 0) {
      throw new ApiError('VALIDATION_ERROR', 'No accounting period covers that date. Open it first.')
    }
    if (period.rows[0].status !== 'open') {
      throw ApiError.periodClosed(localDay(period.rows[0].ends_on))
    }

    // --- the counter must be the caller's, and must be sellable ----------
    const terminal = await client.query<{
      id: string
      name: string
      receipt_prefix: string
      tax_rate: string
      vat_type_id: string | null
      tax_inclusive: boolean
      require_shift: boolean
      max_discount_percent: string
    }>(
      `SELECT id, name, receipt_prefix, tax_rate, vat_type_id, tax_inclusive, require_shift, max_discount_percent
         FROM pos_terminals
        WHERE id = $1 AND branch_id = $2 AND is_active`,
      [input.terminalId, principal.branchId],
    )
    if (terminal.rowCount === 0) throw new ApiError('NOT_FOUND', 'That counter is not available in your branch.')
    const till = terminal.rows[0]

    // --- a register is required when the till says so, and must be open ---
    const registerId: string | null = input.registerId ?? null
    if (till.require_shift) {
      if (!registerId) throw new ApiError('VALIDATION_ERROR', 'Open the register before selling.')
      const open = await client.query(
        `SELECT id FROM registers WHERE id = $1 AND branch_id = $2 AND status = 'open'`,
        [registerId, principal.branchId],
      )
      if (open.rowCount === 0) throw new ApiError('CONFLICT', 'That register is not open.')
    }

    // --- discounts beyond the till's ceiling need the manager grant ------
    if (!listAllows(principal.permissions, PERMISSION.salesDiscount)) {
      const ceiling = Number(till.max_discount_percent)
      const prices = await client.query<{ id: string; price: string }>(
        `SELECT id, price FROM products WHERE id = ANY($1::uuid[])`,
        [input.lines.map((line) => line.productId)],
      )
      const byId = new Map(prices.rows.map((row) => [row.id, Number(row.price)]))
      for (const line of input.lines) {
        const unit = byId.get(line.productId)
        if (unit === undefined || line.discount === 0) continue
        const gross = unit * line.quantity
        if (gross > 0 && (line.discount / gross) * 100 > ceiling) {
          throw ApiError.forbidden(PERMISSION.salesDiscount, await rolesHolding(PERMISSION.salesDiscount))
        }
      }
    }

    // --- gift cards must exist and be live -------------------------------
    // Whether a card has enough on it is deliberately NOT checked here. Only the update
    // in the statement below can decide that without a race, because two tills reading
    // "10.00 available" and both spending it is the same bug as overselling a shelf.
    // What belongs here is the question with no race in it — does this card exist and is
    // it switched on — because a cashier told "the card is short" when the id was never
    // issued is a wrong instruction, and they will try again.
    const cardTenders = input.payments.filter((payment) => payment.method === 'gift_card')
    if (cardTenders.length) {
      const cardIds = cardTenders.map((payment) => payment.giftCardId as string)
      if (new Set(cardIds).size !== cardIds.length) {
        // Two rows against one card would each be checked against the same starting
        // balance, and one of them would win arbitrarily.
        throw new ApiError('VALIDATION_ERROR', 'A gift card can be used once per sale. Combine the amounts into one tender.')
      }
      const cards = await client.query<{ id: string }>(
        `SELECT id FROM gift_cards WHERE id = ANY($1::uuid[]) AND active`,
        [cardIds],
      )
      if (cards.rowCount !== cardIds.length) {
        throw new ApiError('VALIDATION_ERROR', 'One of the gift cards is not known here, or has been retired.')
      }
    }

    // --- the receipt number is allocated by the database ------------------
    // `next_receipt_number` is an UPDATE … RETURNING, so concurrent sales on this
    // terminal serialise on that one row and no two documents can share a number.
    const sequence = await client.query<{ n: string }>('SELECT next_receipt_number($1) AS n', [till.id])
    const receiptNo = `${till.receipt_prefix}-${sequence.rows[0].n}`

    const written = await client.query<{
      id: string
      receipt_no: string
      sale_on: string
      subtotal: string
      discount: string
      tax: string
      total: string
      tenders: { method: string; amount: string }[]
      missing_lines: number
      unpriced_lines: number
      bad_product_lines: number
      movement_count: number
      payment_count: number
      paid: string
      cash_taken: string
      drawer_touched: number
      gift_spent: number
      gift_payments: number
      gift_entries: number
      gift_taken: string
    }>(SALE_STATEMENT, [
      principal.branchId,
      JSON.stringify(input.lines.map((line) => ({
        productId: line.productId,
        quantity: String(line.quantity),
        unitId: line.unitId ?? null,
        discount: String(line.discount),
      }))),
      receiptNo,
      registerId,
      till.tax_rate,
      till.tax_inclusive,
      input.customerId ?? null,
      principal.staffId,
      input.terminalId,
      till.vat_type_id,
      saleOn,
      idempotencyKey,
      `sale ${receiptNo}`,
      // Amounts travel as strings for the same reason they arrive as strings: a JS number
      // in a money payload is how binary floating point gets into a legal document.
      JSON.stringify(input.payments.map((payment) => ({
        method: payment.method,
        amount: String(payment.amount),
        reference: payment.reference ?? null,
        giftCardId: payment.giftCardId ?? null,
      }))),
      principal.name,
    ])

    const sale = written.rows[0]
    if (!sale) throw new ApiError('INTERNAL', 'The sale was not written.')

    // Every refusal below happens inside the transaction, so the allocated receipt
    // number, the stock and the movements all unwind together.
    if (Number(sale.bad_product_lines) > 0 || Number(sale.unpriced_lines) > 0) {
      throw new ApiError('VALIDATION_ERROR', 'One of the items is not sellable here.')
    }
    if (Number(sale.missing_lines) > 0) {
      throw new ApiError('INSUFFICIENT_STOCK', 'There is not enough stock for one of the lines.')
    }
    if (Number(sale.payment_count) !== input.payments.length) {
      throw new ApiError('VALIDATION_ERROR', 'One of the tenders is not accepted here.')
    }
    if (toCents(sale.paid) !== toCents(sale.total)) {
      throw new ApiError('VALIDATION_ERROR', 'The tendered amount does not match the total.')
    }
    // Every gift-card tender had to find a card to spend. The count is read back from the
    // update itself rather than trusted from the request, so a card that was short, switched
    // off between the pre-check and now, or never existed lands here — and here means the
    // whole sale unwinds, including the stock that already left the shelf in this statement.
    const giftTenders = input.payments.filter((payment) => payment.method === 'gift_card').length
    if (Number(sale.gift_spent) !== giftTenders || Number(sale.gift_payments) !== giftTenders) {
      throw new ApiError('INSUFFICIENT_BALANCE', 'A gift card on this sale is unknown, switched off, or has too little left on it.')
    }
    if (Number(sale.gift_entries) !== giftTenders) {
      // The balance moved and the ledger did not. That is not a customer-facing problem, it
      // is a broken invariant, and it must not be allowed to persist out of this call.
      throw new ApiError('INTERNAL', 'A gift card balance moved without its ledger entry. Nothing was saved.')
    }

    // The drawer moved INTO the statement above, so there is deliberately no write
    // here. Adding one would count the same notes twice: `v_pos_drawer` sums
    // `registers.cash_sales` together with the manual in/out movements, so a sale
    // recorded in both places makes the drawer look long by its own takings at close.
    const cashTaken = Number(sale.cash_taken)
    if (cashTaken > 0 && !registerId) {
      // Cash was taken but no register was given: the money exists and nowhere in the
      // shop's drawer math does it appear. That is a shift that cannot be closed, so
      // it is refused rather than recorded.
      throw new ApiError(
        'VALIDATION_ERROR',
        'Cash tenders need a register, or the drawer cannot be reconciled at close.',
      )
    }

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'sale.created',
      target: `sale:${sale.id}`,
      metadata: {
        receipt_no: sale.receipt_no,
        total: sale.total,
        cash: cashTaken,
        // Money that came off a stored-value liability, recorded next to the cash figure
        // it is not: a shift reconciles on cash alone, and a day's takings are total minus
        // what the cards already paid for.
        gift: sale.gift_taken,
        register_id: registerId,
        backdated: saleOn !== today,
      },
    })

    return {
      id: sale.id,
      receiptNo: sale.receipt_no,
      saleOn: sale.sale_on,
      subtotal: sale.subtotal,
      discount: sale.discount,
      tax: sale.tax,
      total: sale.total,
      payments: input.payments.map((payment) => ({
        method: payment.method,
        amount: String(payment.amount),
        giftCardId: payment.giftCardId ?? null,
      })),
    }
  }
}

// ---------------------------------------------------------------------------
// Reading one receipt in full, and correcting its attribution
// ---------------------------------------------------------------------------

export type SaleDetailLine = {
  id: string
  productId: string
  name: string
  sku: string | null
  quantity: string
  unitName: string | null
  baseUnitName: string | null
  fraction: string
  quantityBase: string
  unitPrice: string
  discount: string
  lineTotal: string
}

export type SaleDetailPayment = {
  id: string
  method: string
  amount: string
  reference: string | null
  paidOn: string
}

export type SaleDetailReturn = {
  id: string
  returnNo: string
  amount: string
  reason: string | null
  restocked: boolean
  returnedOn: string
  createdAt: string
  staffName: string | null
}

export type SaleDetail = {
  id: string
  receiptNo: string
  saleOn: string
  createdAt: string
  status: string
  channel: string
  subtotal: string
  discount: string
  lineDiscount: string
  tax: string
  taxRate: string
  taxInclusive: boolean
  rounding: string
  total: string
  staffId: string | null
  staffName: string | null
  customerId: string | null
  customerName: string | null
  customerPhone: string | null
  branchName: string
  terminalName: string | null
  voidedAt: string | null
  voidedByName: string | null
  voidReason: string | null
  backdated: boolean
  backdatedByName: string | null
  backdateReason: string | null
  lines: SaleDetailLine[]
  payments: SaleDetailPayment[]
  returns: SaleDetailReturn[]
}

type SaleDetailHeaderRow = {
  id: string
  receipt_no: string
  sale_on: string
  created_at: Date
  status: string
  channel: string
  subtotal: string
  discount: string
  line_discount: string
  tax: string
  tax_rate: string
  tax_inclusive: boolean
  rounding: string
  total: string
  staff_id: string | null
  staff_name: string | null
  customer_id: string | null
  customer_name: string | null
  customer_phone: string | null
  branch_name: string
  terminal_name: string | null
  voided_at: Date | null
  void_reason: string | null
  voided_by_name: string | null
  backdated: boolean
  backdated_by_name: string | null
  backdate_reason: string | null
}

// One receipt's header, read by primary key and scoped to the caller's branch. The
// own-scope predicate is a bind parameter rather than a filter applied afterwards, so a
// cashier holding only `sales.view_own` cannot tell an unknown id from a colleague's.
const SALE_DETAIL_HEADER = `
  SELECT s.id, s.receipt_no,
         to_char(s.sale_on, 'YYYY-MM-DD') AS sale_on,
         s.created_at, s.status, s.channel,
         s.subtotal::text AS subtotal, s.discount::text AS discount,
         s.line_discount::text AS line_discount, s.tax::text AS tax,
         s.tax_rate::text AS tax_rate, s.tax_inclusive, s.rounding::text AS rounding,
         s.total::text AS total,
         s.staff_id, st.name AS staff_name,
         s.customer_id, c.name AS customer_name, c.phone AS customer_phone,
         b.name AS branch_name, t.name AS terminal_name,
         s.voided_at, s.void_reason, vb.name AS voided_by_name,
         (s.backdated_by IS NOT NULL) AS backdated,
         bb.name AS backdated_by_name, s.backdate_reason
    FROM sales s
    JOIN branches b ON b.id = s.branch_id
    LEFT JOIN staff st ON st.id = s.staff_id
    LEFT JOIN customers c ON c.id = s.customer_id
    LEFT JOIN pos_terminals t ON t.id = s.terminal_id
    LEFT JOIN staff vb ON vb.id = s.voided_by
    LEFT JOIN staff bb ON bb.id = s.backdated_by
   WHERE s.id = $1
     AND s.branch_id = $2
     AND ($3::uuid IS NULL OR s.staff_id = $3::uuid)`

// Every child read walks an index added for this path (`sale_items_sale_id_idx`,
// `sale_payments_sale_id_idx`, `sale_returns_sale_idx`), so one receipt costs one row per
// line and never a scan of the line tables.
const SALE_DETAIL_LINES = `
  SELECT si.id, si.product_id, COALESCE(p.name, 'Item') AS name, p.sku,
         si.quantity::text AS quantity, si.unit_name, si.base_unit_name,
         si.fraction::text AS fraction, si.quantity_base::text AS quantity_base,
         si.unit_price::text AS unit_price, si.discount::text AS discount,
         si.line_total::text AS line_total
    FROM sale_items si
    LEFT JOIN products p ON p.id = si.product_id
   WHERE si.sale_id = $1
   ORDER BY si.id`

const SALE_DETAIL_PAYMENTS = `
  SELECT sp.id, sp.method::text AS method, sp.amount::text AS amount, sp.reference,
         to_char(sp.paid_on, 'YYYY-MM-DD') AS paid_on
    FROM sale_payments sp
   WHERE sp.sale_id = $1
   ORDER BY sp.created_at, sp.id`

const SALE_DETAIL_RETURNS = `
  SELECT sr.id, sr.return_no, sr.amount::text AS amount, sr.reason, sr.restocked,
         to_char(sr.returned_on, 'YYYY-MM-DD') AS returned_on,
         sr.created_at, st.name AS staff_name
    FROM sale_returns sr
    LEFT JOIN staff st ON st.id = sr.staff_id
   WHERE sr.sale_id = $1
   ORDER BY sr.created_at, sr.id`

/**
 * One receipt in full: header, lines, tenders, returns and the void trail.
 *
 * The dialog reads this rather than reusing the list row because the list deliberately
 * carries no money detail — a list endpoint that shipped every line of every receipt would
 * be a second, heavier copy of the same document. Authorization is `salesScope`, the same
 * rule the list uses: branch-wide for `sales.view`, own rows only for `sales.view_own`.
 */
export async function getSale(principal: Principal, saleId: string): Promise<SaleDetail> {
  const scope = salesScope(principal)
  if (scope === 'none') {
    throw ApiError.forbidden('sales.view', await rolesHolding('sales.view'))
  }

  const header = await query<SaleDetailHeaderRow>(SALE_DETAIL_HEADER, [
    saleId,
    principal.branchId,
    scope === 'own' ? principal.staffId : null,
  ])
  const sale = header.rows[0]
  // Another branch's sale, or another cashier's when the caller only holds `view_own`,
  // answers exactly like an id that does not exist.
  if (!sale) throw new ApiError('NOT_FOUND', 'There is no sale with that reference.')

  const [lines, payments, returns] = await Promise.all([
    query<{
      id: string
      product_id: string
      name: string
      sku: string | null
      quantity: string
      unit_name: string | null
      base_unit_name: string | null
      fraction: string
      quantity_base: string
      unit_price: string
      discount: string
      line_total: string
    }>(SALE_DETAIL_LINES, [saleId]),
    query<{ id: string; method: string; amount: string; reference: string | null; paid_on: string }>(
      SALE_DETAIL_PAYMENTS,
      [saleId],
    ),
    query<{
      id: string
      return_no: string
      amount: string
      reason: string | null
      restocked: boolean
      returned_on: string
      created_at: Date
      staff_name: string | null
    }>(SALE_DETAIL_RETURNS, [saleId]),
  ])

  return {
    id: sale.id,
    receiptNo: sale.receipt_no,
    saleOn: sale.sale_on,
    createdAt: sale.created_at.toISOString(),
    status: sale.status,
    channel: sale.channel,
    subtotal: sale.subtotal,
    discount: sale.discount,
    lineDiscount: sale.line_discount,
    tax: sale.tax,
    taxRate: sale.tax_rate,
    taxInclusive: sale.tax_inclusive,
    rounding: sale.rounding,
    total: sale.total,
    staffId: sale.staff_id,
    staffName: sale.staff_name,
    customerId: sale.customer_id,
    customerName: sale.customer_name,
    customerPhone: sale.customer_phone,
    branchName: sale.branch_name,
    terminalName: sale.terminal_name,
    voidedAt: sale.voided_at ? sale.voided_at.toISOString() : null,
    voidedByName: sale.voided_by_name,
    voidReason: sale.void_reason,
    backdated: sale.backdated,
    backdatedByName: sale.backdated_by_name,
    backdateReason: sale.backdate_reason,
    lines: lines.rows.map((row) => ({
      id: row.id,
      productId: row.product_id,
      name: row.name,
      sku: row.sku,
      quantity: row.quantity,
      unitName: row.unit_name,
      baseUnitName: row.base_unit_name,
      fraction: row.fraction,
      quantityBase: row.quantity_base,
      unitPrice: row.unit_price,
      discount: row.discount,
      lineTotal: row.line_total,
    })),
    payments: payments.rows.map((row) => ({
      id: row.id,
      method: row.method,
      amount: row.amount,
      reference: row.reference,
      paidOn: row.paid_on,
    })),
    returns: returns.rows.map((row) => ({
      id: row.id,
      returnNo: row.return_no,
      amount: row.amount,
      reason: row.reason,
      restocked: row.restocked,
      returnedOn: row.returned_on,
      createdAt: row.created_at.toISOString(),
      staffName: row.staff_name,
    })),
  }
}

/**
 * Correct who a posted sale belongs to, and/or which trading day it lands on.
 *
 * WHY ONLY THESE TWO FIELDS
 *   `updateSaleSchema` has no price, line, tender or total, and this function does not
 *   touch those tables. A posted sale's money is the document the customer holds; reversing
 *   it is `voidSale` (which leaves the number and every reversal trail) and sending goods
 *   back is `createSaleReturn`. Letting this path edit a line would be an edit with no
 *   audit of the difference, no stock movement and no drawer entry — three ways to make the
 *   book disagree with the shelf.
 *
 * WHO MAY DO IT
 *   `sales.create` — whoever can ring a sale can fix who it was for — plus the same scope
 *   rule as reading: `sales.view_own` holders may only correct their own receipts. Moving
 *   the trading day additionally needs `sales.backdate`, because that grant is the shop's
 *   control over which day's books a sale lands in, and the target day must sit inside an
 *   open accounting period exactly as a new sale would.
 *
 * A VOIDED RECEIPT IS CLOSED
 *   Its money has already been reversed and the row records who reversed it and why.
 *   Re-attributing it afterwards would rewrite history that an auditor has already sampled.
 */
export async function updateSale(
  principal: Principal,
  saleId: string,
  input: UpdateSaleInput,
): Promise<SaleDetail> {
  const scope = salesScope(principal)
  if (scope === 'none') {
    throw ApiError.forbidden('sales.view', await rolesHolding('sales.view'))
  }
  if (!listAllows(principal.permissions, PERMISSION.salesCreate)) {
    throw ApiError.forbidden(PERMISSION.salesCreate, await rolesHolding(PERMISSION.salesCreate))
  }

  await withTransaction(async (client) => {
    const found = await client.query<{
      id: string
      receipt_no: string
      status: string
      staff_id: string | null
      customer_id: string | null
      sale_on: string
    }>(
      `SELECT id, receipt_no, status, staff_id, customer_id,
              to_char(sale_on, 'YYYY-MM-DD') AS sale_on
         FROM sales
        WHERE id = $1 AND branch_id = $2
        FOR UPDATE`,
      [saleId, principal.branchId],
    )
    const sale = found.rows[0]
    if (!sale) throw new ApiError('NOT_FOUND', 'There is no sale with that reference.')
    if (scope === 'own' && sale.staff_id !== principal.staffId) {
      throw new ApiError('NOT_FOUND', 'There is no sale with that reference.')
    }
    if (sale.status === 'voided') {
      throw new ApiError('CONFLICT', `Receipt ${sale.receipt_no} was voided. A voided receipt cannot be edited.`)
    }

    const sets: string[] = []
    const params: unknown[] = [saleId]
    const changes: Record<string, unknown> = {}

    if (input.customerId !== undefined && input.customerId !== sale.customer_id) {
      let customerName: string | null = null
      if (input.customerId) {
        const customer = await client.query<{ id: string; name: string }>(
          `SELECT id, name FROM customers WHERE id = $1`,
          [input.customerId],
        )
        if (customer.rowCount === 0) {
          throw new ApiError('VALIDATION_ERROR', 'That customer is not in the register.', {
            details: { field: 'customerId' },
          })
        }
        customerName = customer.rows[0].name
      }
      params.push(input.customerId)
      sets.push(`customer_id = $${params.length}`)
      changes.customer = {
        from: sale.customer_id,
        to: input.customerId,
        to_name: customerName,
      }
    }

    if (input.saleOn !== undefined && input.saleOn !== sale.sale_on) {
      const today = localDay()
      if (input.saleOn > today) {
        throw new ApiError('VALIDATION_ERROR', 'A sale cannot be dated in the future.')
      }
      if (!listAllows(principal.permissions, PERMISSION.salesBackdate)) {
        throw ApiError.forbidden(PERMISSION.salesBackdate, await rolesHolding(PERMISSION.salesBackdate))
      }

      // The new day must be inside an open period, worded exactly like the sale path:
      // moving a document into a closed book is the same defect whether it was rung there
      // or moved there afterwards.
      const period = await client.query<{ status: string; ends_on: Date }>(
        `SELECT status, ends_on FROM accounting_periods
          WHERE (branch_id = $1 OR branch_id IS NULL)
            AND $2::date >= starts_on AND $2::date <= ends_on
          ORDER BY branch_id NULLS LAST`,
        [principal.branchId, input.saleOn],
      )
      if (period.rowCount === 0) {
        throw new ApiError('VALIDATION_ERROR', 'No accounting period covers that date. Open it first.')
      }
      if (period.rows[0].status !== 'open') {
        throw ApiError.periodClosed(localDay(period.rows[0].ends_on))
      }

      // A receipt dated on today is not backdated, so the stamp clears; any other day
      // keeps the name and the reason on the row, because a moved trading day with no
      // explanation is indistinguishable from a posting mistake.
      const stillBackdated = input.saleOn !== today
      const reason = stillBackdated ? (input.backdateReason?.trim() ?? '') : null
      if (stillBackdated && (!reason || reason.length < 3)) {
        throw new ApiError('VALIDATION_ERROR', 'Say why this receipt is dated a different day.', {
          details: { field: 'backdateReason' },
        })
      }

      params.push(input.saleOn)
      const dayParam = params.length
      params.push(stillBackdated ? principal.staffId : null)
      const byParam = params.length
      params.push(reason)
      const reasonParam = params.length
      sets.push(
        `sale_on = $${dayParam}::date`,
        `backdated_by = $${byParam}`,
        `backdate_reason = $${reasonParam}`,
      )
      changes.sale_on = { from: sale.sale_on, to: input.saleOn, reason }
    }

    // Nothing actually differed (the form sent the same values): no write, no audit row.
    if (sets.length === 0) return

    await client.query(`UPDATE sales SET ${sets.join(', ')} WHERE id = $1`, params)

    // Attribution is a fact an auditor may need to trace back to a person, so the change
    // carries the before and after values in the same transaction as the row itself.
    await auditIn(client, {
      staffId: principal.staffId,
      action: 'sale.updated',
      target: `sale:${sale.id}`,
      metadata: { receipt_no: sale.receipt_no, changes },
    })
  })

  return getSale(principal, saleId)
}
