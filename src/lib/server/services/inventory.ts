import 'server-only'

// The reads the stock screens make: what is on the shelf, how it got there, and what a stock
// document is allowed to be about.
//
// NONE OF THEM TAKE A BRANCH FROM THE REQUEST
//   The branch is `principal.branchId`. A query parameter naming it would let one
//   shop read another's shelf, and unlike a wrong report that is a number a person
//   will act on — they will order stock that is already sitting in the next town.
//
// WHY THE STOCK PAGE SORTS IN THE DATABASE
//   Ordering by product name is what the screen shows, so the ordering has to be part
//   of the page rather than a sort applied to the fifty rows the client happens to
//   hold: sorting a page is not sorting a list, and the next page would restart the
//   alphabet. The cost is a sort of THIS BRANCH'S stock rows — bounded by how many
//   products one shop stocks, which is the subject of the page — not of the chain's
//   history. If a branch ever carries enough SKUs for that to stop being instant, the
//   answer is a search index on the name (trigram) or a materialised shelf view, not
//   an OFFSET and not a client-side sort.

import { query } from '../db/pool'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import type { Principal } from '../security/session'
import type { MovementSearchQuery, StockProductSearchQuery, StockSearchQuery } from '../contracts/inventory'
import { z } from 'zod'

// ---------------------------------------------------------------------------
// On hand
// ---------------------------------------------------------------------------

const stockCursorSchema = z.object({
  name: z.string().min(1),
  id: z.string().uuid(),
})

export type StockRow = {
  productId: string
  sku: string
  name: string
  branchId: string
  branchName: string
  /** Base units. A string, because `numeric` never becomes a float on this side. */
  onHand: string
  reserved: string
  reorderPoint: string
  /** Derived by the database from the same numbers it returns, so it cannot disagree with them. */
  status: 'out' | 'low' | 'ok'
}

type StockLevelRow = {
  product_id: string
  sku: string
  name: string
  branch_id: string
  branch_name: string
  on_hand: string
  reserved: string
  reorder_point: string
  status: StockRow['status']
}

export async function listStock(
  principal: Principal,
  params: StockSearchQuery,
): Promise<CursorPage<StockRow>> {
  const cursor = params.cursor ? stockCursorSchema.parse(decodeCursor(params.cursor, stockCursorSchema)) : null
  const search = params.q?.trim() ? params.q.trim() : null

  const rows = await query<StockLevelRow>(
    `SELECT sl.product_id,
            p.sku,
            p.name,
            sl.branch_id,
            b.name AS branch_name,
            sl.on_hand::text,
            sl.reserved::text,
            p.reorder_point::text AS reorder_point,
            CASE
              WHEN sl.on_hand <= 0                THEN 'out'
              WHEN sl.on_hand <= p.reorder_point  THEN 'low'
              ELSE 'ok'
            END AS status
       FROM stock_levels sl
       JOIN products p ON p.id = sl.product_id
       JOIN branches b ON b.id = sl.branch_id
      WHERE sl.branch_id = $1
        AND ($2::text IS NULL OR p.name ILIKE '%' || $2 || '%' OR p.sku ILIKE '%' || $2 || '%')
        AND ($3::boolean IS NOT TRUE OR sl.on_hand <= p.reorder_point)
        AND ($4::text IS NULL OR (p.name, p.id) > ($4::text, $5::uuid))
      ORDER BY p.name, p.id
      LIMIT $6`,
    [
      principal.branchId,
      search,
      params.lowOnly ?? false,
      cursor?.name ?? null,
      cursor?.id ?? null,
      params.limit + 1,
    ],
  )

  const page = toCursorPage(rows.rows, params.limit, (row) => encodeCursor({ name: row.name, id: row.product_id }))

  return {
    ...page,
    rows: page.rows.map((row) => ({
      productId: row.product_id,
      sku: row.sku,
      name: row.name,
      branchId: row.branch_id,
      branchName: row.branch_name,
      onHand: row.on_hand,
      reserved: row.reserved,
      reorderPoint: row.reorder_point,
      status: row.status,
    })),
  }
}

// ---------------------------------------------------------------------------
// The movement ledger
// ---------------------------------------------------------------------------

const movementCursorSchema = z.object({
  occurredAt: z.string().min(10),
  id: z.string().uuid(),
})

export type MovementRow = {
  id: string
  occurredAt: string
  type: string
  /** Signed base units. Positive in, negative out — the ledger's own convention. */
  quantity: string
  productId: string
  productName: string
  sku: string
  branchId: string
  branchName: string
  reference: string | null
  note: string | null
  staffName: string | null
}

type MovementDbRow = {
  id: string
  occurred_at: Date
  type: string
  quantity: string
  product_id: string
  product_name: string
  sku: string
  branch_id: string
  branch_name: string
  reference: string | null
  note: string | null
  staff_name: string | null
}

/**
 * The ledger, newest first, keyset on (occurred_at, id).
 *
 * `occurred_at` is the instant it was keyed, not the document's business date — the
 * schema decided that in 0002 and this reads it rather than inventing a second
 * ordering. A backdated adjustment therefore appears where it was written, and its
 * `reference` is what ties it to the day it claims.
 *
 * The composite comparison includes the id because a single transfer writes both legs
 * in the same millisecond; without it a page boundary could skip or repeat a row.
 */
export async function listMovements(
  principal: Principal,
  params: MovementSearchQuery,
): Promise<CursorPage<MovementRow>> {
  const cursor = params.cursor
    ? movementCursorSchema.parse(decodeCursor(params.cursor, movementCursorSchema))
    : null

  const rows = await query<MovementDbRow>(
    `SELECT m.id,
            m.occurred_at,
            m.type::text AS type,
            m.quantity::text,
            m.product_id,
            p.name AS product_name,
            p.sku,
            m.branch_id,
            b.name AS branch_name,
            m.reference,
            m.note,
            st.name AS staff_name
       FROM stock_movements m
       JOIN products p ON p.id = m.product_id
       JOIN branches b ON b.id = m.branch_id
       LEFT JOIN staff st ON st.id = m.staff_id
      WHERE m.branch_id = $1
        AND ($2::uuid IS NULL OR m.product_id = $2::uuid)
        AND ($3::movement_type IS NULL OR m.type = $3::movement_type)
        AND ($4::date IS NULL OR m.occurred_at >= $4::date)
        -- "to Tuesday" includes Tuesday: the bound is the day AFTER the one asked for,
        -- compared as an instant, so a movement at 23:59 is inside the range.
        AND ($5::date IS NULL OR m.occurred_at < ($5::date + INTERVAL '1 day'))
        AND ($6::timestamptz IS NULL OR (m.occurred_at, m.id) < ($6::timestamptz, $7::uuid))
      ORDER BY m.occurred_at DESC, m.id DESC
      LIMIT $8`,
    [
      principal.branchId,
      params.productId ?? null,
      params.type ?? null,
      params.from ?? null,
      params.to ?? null,
      cursor?.occurredAt ?? null,
      cursor?.id ?? null,
      params.limit + 1,
    ],
  )

  const page = toCursorPage(rows.rows, params.limit, (row) =>
    encodeCursor({ occurredAt: row.occurred_at.toISOString(), id: row.id }),
  )

  return {
    ...page,
    rows: page.rows.map((row) => ({
      id: row.id,
      occurredAt: row.occurred_at.toISOString(),
      type: row.type,
      quantity: row.quantity,
      productId: row.product_id,
      productName: row.product_name,
      sku: row.sku,
      branchId: row.branch_id,
      branchName: row.branch_name,
      reference: row.reference,
      note: row.note,
      staffName: row.staff_name,
    })),
  }
}


// ---------------------------------------------------------------------------
// The picker: what a stock document may be about
// ---------------------------------------------------------------------------

/** One product as a stock line sees it. No money anywhere in this row. */
export type StockProductRow = {
  id: string
  sku: string
  name: string
  barcode: string | null
  status: 'active' | 'archived'
  /** This branch's shelf, in base units. Zero is the honest answer where it has never been held. */
  onHand: string
  baseUnitName: string | null
  /**
   * The pack rows, with the ids the contracts take.
   *
   * A transfer line typed "2 Carton" is only meaningful as an id: `resolveUnit` looks the unit up
   * among THIS product's pack rows, and a name is how a 24× error gets in when two units are spelled
   * the same way.
   */
  units: { unitId: string; name: string; abbreviation: string; fraction: string }[]
  saleable: boolean
  purchasable: boolean
  rawMaterial: boolean
}

type StockProductDbRow = {
  id: string
  sku: string
  name: string
  barcode: string | null
  status: 'active' | 'archived'
  on_hand: string
  base_unit_name: string | null
  units: StockProductRow['units'] | null
  saleable: boolean
  purchasable: boolean
  raw_material: boolean
}

/**
 * Search the products a stock document can name.
 *
 * WHICH PRODUCTS, AND WHY THAT IS NOT "THE ACTIVE ONES"
 *   The till offers `status = 'active'` and nothing else, because a retired product must not be
 *   sold. A stock document has the opposite problem: the shelf can be wrong about a product the shop
 *   stopped selling — that is exactly what an adjustment or a final count is for. So an archived
 *   product is offered when THIS branch holds or has held a quantity of it, and is not offered when
 *   it never arrived here, which keeps the picker's 20 rows useful instead of alphabetical trivia.
 *
 * NO COST, NO PRICE, NO MARGIN
 *   `inventory.view` is a grant about quantities. The transfer, adjustment and count contracts carry
 *   no money at all, so a cost column here would be a figure the operator can see, quote and want
 *   entered — with nowhere honest to put it.
 */
export async function searchStockProducts(
  principal: Principal,
  params: StockProductSearchQuery,
): Promise<{ rows: StockProductRow[]; hasMore: boolean }> {
  const term = params.q?.trim() || null

  // One row more than the page, so `hasMore` is a fact: the picker is told to narrow its search
  // rather than being shown a truncated list it cannot tell is truncated.
  const result = await query<StockProductDbRow>(
    `SELECT p.id, p.sku, p.name, p.barcode, p.status,
            bu.name AS base_unit_name,
            COALESCE(sl.on_hand, 0)::text AS on_hand,
            p.saleable, p.purchasable, p.raw_material,
            COALESCE((
              SELECT jsonb_agg(
                       jsonb_build_object('unitId', pu.unit_id, 'name', u.name,
                                          'abbreviation', u.abbreviation,
                                          'fraction', pu.fraction::text)
                         ORDER BY pu.fraction DESC)
                FROM product_units pu
                JOIN units u ON u.id = pu.unit_id
               WHERE pu.product_id = p.id
            ), '[]'::jsonb) AS units
       FROM products p
       LEFT JOIN units bu ON bu.id = p.unit_id
       LEFT JOIN stock_levels sl ON sl.product_id = p.id AND sl.branch_id = $1
      WHERE ($2::text IS NULL OR p.barcode = $2
                           OR p.name ILIKE '%' || $2 || '%'
                           OR p.sku ILIKE '%' || $2 || '%')
        AND (p.status = 'active' OR COALESCE(sl.on_hand, 0) <> 0)
      ORDER BY p.name, p.id
      LIMIT $3`,
    [principal.branchId, term, params.limit + 1],
  )

  const hasMore = result.rows.length > params.limit
  return {
    hasMore,
    rows: result.rows.slice(0, params.limit).map((row) => ({
      id: row.id,
      sku: row.sku,
      name: row.name,
      barcode: row.barcode,
      status: row.status,
      onHand: row.on_hand,
      baseUnitName: row.base_unit_name,
      units: Array.isArray(row.units) ? row.units : [],
      saleable: row.saleable,
      purchasable: row.purchasable,
      rawMaterial: row.raw_material,
    })),
  }
}
