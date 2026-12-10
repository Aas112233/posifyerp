import 'server-only'

import { query } from '../db/pool'
import type { Principal } from '../security/session'
import type { TillCatalogQuery, TillContextQuery } from '../contracts/pos'

/**
 * The counter's read side: what terminal am I on, which drawer is open, what can I sell.
 *
 * WHY THESE READS LIVE ON THE SERVER
 *   Every one of these facts is already in the database, and the POS screen currently keeps a
 *   second copy of all of them in `src/lib/data/pos.ts` — invented terminals, invented drawers,
 *   an invented catalogue. Two representations of one fact is the failure this project names
 *   repeatedly, and a till is where it costs money: a sale priced from a client copy of the
 *   catalogue, against a drawer the server has never heard of.
 *
 * WHAT IS NOT HERE, AND THAT IS DELIBERATE
 *   No branch id, no tax rate to charge, no receipt number. The branch is the session's, the
 *   tax rate belongs to the terminal row, and the number is allocated by `next_receipt_number`
 *   at the moment the sale commits. A response that carried them would invite a client to send
 *   them back.
 */

export type TillTerminal = {
  id: string
  name: string
  receiptPrefix: string
  /** Strings, because a rate that has been through a JS float is a rounding argument. */
  taxRate: string
  taxInclusive: boolean
  requireShift: boolean
  voidWindowMinutes: number | null
  maxDiscountPercent: string
  allowDiscount: boolean
  allowPriceChange: boolean
  allowNegativeStock: boolean
  roundingIncrement: string
  quickAmounts: string[]
  paperFormat: string
  printOnSale: boolean
}

export type TillRegister = {
  id: string
  name: string
  status: string
  floatAmount: string
  cashSales: string
  openedAt: string
  /** From `v_pos_drawer`: what should be in the drawer right now. The till shows it because a
   *  cashier who cannot see the expected figure cannot reconcile a shift. */
  expectedCash: string
  /** What was last counted, or null when nobody has counted yet. Returned raw and never
   *  subtracted here: "short", "over" and "not counted" are three different states at a
   *  counter, and a server that collapses them into one signed number loses that. */
  countedCash: string | null
}

export type TillContext = {
  terminals: TillTerminal[]
  /** The open drawer on each terminal, keyed by terminal id. Absent when the shift is closed —
   *  which is a fact the till must be able to distinguish from "not loaded yet". */
  openRegisters: Record<string, TillRegister>
}

const CONTEXT_STATEMENT = `
  SELECT t.id, t.name, t.receipt_prefix, t.tax_rate::text AS tax_rate, t.tax_inclusive,
         t.require_shift, t.void_window_minutes, t.max_discount_percent::text AS max_discount_percent,
         t.allow_discount, t.allow_price_change, t.allow_negative_stock,
         t.rounding_increment::text AS rounding_increment, t.quick_amounts, t.paper_format,
         t.print_on_sale,
         r.id AS register_id, r.name AS register_name, r.status AS register_status,
         r.float_amount::text AS float_amount, r.cash_sales::text AS cash_sales, r.opened_at,
         d.expected_cash::text AS expected_cash, r.counted_cash::text AS counted_cash
    FROM pos_terminals t
    LEFT JOIN LATERAL (
      SELECT g.* FROM registers g
       WHERE g.terminal_id = t.id AND g.status = 'open'
       ORDER BY g.opened_at DESC LIMIT 1
    ) r ON true
    LEFT JOIN LATERAL (
      -- The view is the only authority on what should be in the drawer. registers.counted_cash
      -- is what somebody last typed in, and the difference between the two is the shift's
      -- variance — a figure the screen shows, not one this query pre-decides, because "short"
      -- versus "over" versus "not counted yet" are three different things at a counter.
      SELECT e.expected_cash FROM v_pos_drawer e WHERE e.register_id = r.id
    ) d ON true
   WHERE t.branch_id = $1 AND t.is_active
     AND ($2::uuid IS NULL OR t.id = $2)
   ORDER BY t.name`

type ContextRow = {
  id: string
  name: string
  receipt_prefix: string
  tax_rate: string
  tax_inclusive: boolean
  require_shift: boolean
  void_window_minutes: number | null
  max_discount_percent: string
  allow_discount: boolean
  allow_price_change: boolean
  allow_negative_stock: boolean
  rounding_increment: string
  quick_amounts: string[] | null
  paper_format: string
  print_on_sale: boolean
  register_id: string | null
  register_name: string | null
  register_status: string | null
  float_amount: string | null
  cash_sales: string | null
  opened_at: Date | null
  expected_cash: string | null
  counted_cash: string | null
}

export async function tillContext(principal: Principal, params: TillContextQuery): Promise<TillContext> {
  const result = await query<ContextRow>(CONTEXT_STATEMENT, [principal.branchId, params.terminalId ?? null])

  const terminals: TillTerminal[] = []
  const openRegisters: Record<string, TillRegister> = {}
  for (const row of result.rows) {
    terminals.push({
      id: row.id,
      name: row.name,
      receiptPrefix: row.receipt_prefix,
      taxRate: row.tax_rate,
      taxInclusive: row.tax_inclusive,
      requireShift: row.require_shift,
      voidWindowMinutes: row.void_window_minutes,
      maxDiscountPercent: row.max_discount_percent,
      allowDiscount: row.allow_discount,
      allowPriceChange: row.allow_price_change,
      allowNegativeStock: row.allow_negative_stock,
      roundingIncrement: row.rounding_increment,
      quickAmounts: row.quick_amounts ?? [],
      paperFormat: row.paper_format,
      printOnSale: row.print_on_sale,
    })
    if (row.register_id && row.register_name && row.register_status && row.float_amount !== null && row.cash_sales !== null && row.opened_at && row.expected_cash !== null) {
      openRegisters[row.id] = {
        id: row.register_id,
        name: row.register_name,
        status: row.register_status,
        floatAmount: row.float_amount,
        cashSales: row.cash_sales,
        openedAt: row.opened_at.toISOString(),
        expectedCash: row.expected_cash,
        countedCash: row.counted_cash,
      }
    }
  }

  return { terminals, openRegisters }
}

export type TillProductUnit = {
  unitId: string
  name: string
  /** How many base units this one is. A carton of 24 is `24`, and stock moves in base units. */
  fraction: string
  barcode: string | null
}

export type TillProduct = {
  id: string
  sku: string
  name: string
  barcode: string | null
  price: string
  cost: string
  categoryId: string | null
  baseUnit: string | null
  /** This branch's figure only. A till that shows the chain's average stock sells stock that
   *  is not there. */
  onHand: string
  units: TillProductUnit[]
}

const CATALOG_STATEMENT = `
  SELECT p.id, p.sku, p.name, p.barcode, p.price::text, p.cost::text, p.category_id,
         bu.name AS base_unit,
         COALESCE(sl.on_hand, 0)::text AS on_hand,
         COALESCE((
           SELECT jsonb_agg(
                    jsonb_build_object('unitId', pu.unit_id, 'name', u.name,
                                       'fraction', pu.fraction::text, 'barcode', pu.barcode)
                      ORDER BY pu.fraction DESC)
             FROM product_units pu
             JOIN units u ON u.id = pu.unit_id
            WHERE pu.product_id = p.id
         ), '[]'::jsonb) AS units
    FROM products p
    LEFT JOIN units bu ON bu.id = p.unit_id
    LEFT JOIN stock_levels sl ON sl.product_id = p.id AND sl.branch_id = $1
   WHERE p.status = 'active'
     AND p.archived_at IS NULL
     AND ($2::uuid IS NULL OR p.category_id = $2)
     AND ($3::text IS NULL OR p.barcode = $3
                       OR p.name ILIKE '%' || $3 || '%'
                       OR p.sku ILIKE '%' || $3 || '%')
     AND ($4::boolean OR COALESCE(sl.on_hand, 0) > 0)
   ORDER BY p.name, p.id
   LIMIT $5`

type CatalogRow = {
  id: string
  sku: string
  name: string
  barcode: string | null
  price: string
  cost: string
  category_id: string | null
  base_unit: string | null
  on_hand: string
  units: TillProductUnit[]
}

/**
 * Search the till catalogue. There is no cursor here, and that is a decision rather than an
 * omission: a cashier does not page through results, they type until the item appears. `limit`
 * caps the read and `hasMore` tells the screen to ask for a narrower query, which is the
 * behaviour a counter actually wants.
 */
export async function tillCatalog(
  principal: Principal,
  params: TillCatalogQuery,
): Promise<{ rows: TillProduct[]; hasMore: boolean }> {
  const term = params.barcode ?? params.q ?? null
  // One extra row is read so `hasMore` is a fact rather than a guess: if the database handed
  // back limit+1 rows, there is something the cashier has not seen and the query is too wide.
  const result = await query<CatalogRow>(CATALOG_STATEMENT, [
    principal.branchId,
    params.category ?? null,
    term,
    params.includeOutOfStock,
    params.limit + 1,
  ])

  const hasMore = result.rows.length > params.limit
  return {
    hasMore,
    rows: result.rows.slice(0, params.limit).map((row) => ({
      id: row.id,
      sku: row.sku,
      name: row.name,
      barcode: row.barcode,
      price: row.price,
      cost: row.cost,
      categoryId: row.category_id,
      baseUnit: row.base_unit,
      onHand: row.on_hand,
      units: Array.isArray(row.units) ? row.units : [],
    })),
  }
}
