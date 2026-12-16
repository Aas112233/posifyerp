import 'server-only'

// Moving stock, in one place.
//
// THE RULE THIS FILE EXISTS TO ENFORCE
//   `stock_levels.on_hand` and `stock_movements` are the same fact stated twice: a
//   level for the question "how many are there?" and a ledger for "how did it get
//   that way?". They are only one fact if they are written together — so every
//   write in this module goes through `postStock`, inside the caller's transaction,
//   and nothing else in the inventory code touches either table.
//
// THE GUARD IS THE UPDATE, NOT A CHECK BEFORE IT
//   "SELECT the level, decide in JavaScript, then UPDATE" is a race: two operators
//   shipping the last carton both read 1 and both succeed, and the shelf goes to
//   −1 after the paperwork says both were sent. The condition is therefore in the
//   UPDATE's own WHERE clause, so the database decides with the row locked. A
//   refusal is a zero-row result, not an exception from a CHECK constraint three
//   statements later, after the header has already been written.
//
// WHY `sales` DOES NOT CALL THIS
//   The till's stock deduction is inside a single statement that also prices the
//   cart, taxes it and splits the tender, because a sale must be priced by the
//   database in one pass (see the note above `SALE_STATEMENT`). It states the same
//   rule — `on_hand >= quantity` in the UPDATE — once, in its own transaction.
//   Two expressions of one rule are acceptable only while they cannot disagree:
//   both refuse below zero, both write a movement row, and both do it in the
//   transaction that owns the document. Do not "unify" them by pulling the sale
//   path apart; do not add a third.

import type { PoolClient } from 'pg'
import { ApiError } from '../http/errors'

export type MovementType =
  | 'sale'
  | 'purchase'
  | 'adjustment'
  | 'transfer_in'
  | 'transfer_out'
  | 'return'
  | 'production_in'
  | 'production_out'
  /** First stock for a product×branch. 0013: the ledger must not open a shelf silently. */
  | 'opening'
  /** A count variance posted by an approved count sheet — reviewed, unlike a typed adjustment. */
  | 'count'

/**
 * How a quantity typed in a unit becomes the base units the ledger stores.
 *
 * The fraction is the product's own, read at the moment of the write: a line being
 * keyed now describes today's packaging, and today's packaging is what the
 * operator was looking at.
 */
export type UnitResolution = {
  unitId: string | null
  unitName: string | null
  unitCode: string | null
  /** Base units per one of `unitName`. Exactly 1 for the base unit itself. */
  fraction: string
  baseUnitId: string | null
  baseUnitName: string | null
  baseUnitCode: string | null
}

/**
 * Resolves the unit an operator typed in, for one product.
 *
 * A unit the product is not stocked in is refused rather than read as the base
 * unit: "5 Carton" quietly becoming "5 Piece" is a 24× stock error that looks like
 * a plausible number on every screen afterwards.
 */
export async function resolveUnit(
  client: PoolClient,
  productId: string,
  unitId: string | null | undefined,
): Promise<UnitResolution> {
  const product = await client.query<{
    unit_id: string | null
    unit_name: string | null
    unit_code: string | null
  }>(
    `SELECT p.unit_id, u.name AS unit_name, u.abbreviation AS unit_code
       FROM products p
       LEFT JOIN units u ON u.id = p.unit_id
      WHERE p.id = $1`,
    [productId],
  )
  const row = product.rows[0]
  if (!row) throw new ApiError('VALIDATION_ERROR', 'One of those products is not in the catalog.')

  // No unit named: the product's own base unit, at a fraction of exactly one.
  if (!unitId) {
    return {
      unitId: row.unit_id,
      unitName: row.unit_name,
      unitCode: row.unit_code,
      fraction: '1',
      baseUnitId: row.unit_id,
      baseUnitName: row.unit_name,
      baseUnitCode: row.unit_code,
    }
  }

  const chosen = await client.query<{
    unit_id: string
    unit_name: string
    unit_code: string
    fraction: string
  }>(
    `SELECT pu.unit_id, u.name AS unit_name, u.abbreviation AS unit_code, pu.fraction::text AS fraction
       FROM product_units pu
       JOIN units u ON u.id = pu.unit_id
      WHERE pu.product_id = $1 AND pu.unit_id = $2`,
    [productId, unitId],
  )
  const picked = chosen.rows[0]
  if (!picked) {
    throw new ApiError(
      'VALIDATION_ERROR',
      'That product is not stocked in the unit this line was entered in. Pick one of its units.',
    )
  }
  return {
    unitId: picked.unit_id,
    unitName: picked.unit_name,
    unitCode: picked.unit_code,
    fraction: picked.fraction,
    baseUnitId: row.unit_id,
    baseUnitName: row.unit_name,
    baseUnitCode: row.unit_code,
  }
}

/**
 * `quantity × fraction`, rounded to the 3 decimals the column stores.
 *
 * Written as a string for the same reason money is: `numeric` reaches JavaScript as
 * a string precisely so it never passes through a float, and multiplying on the way
 * back in would undo that. Three decimals is what `numeric(14,3)` can hold, so the
 * rounding is the column's own precision, not a preference.
 */
export function toBaseQuantity(quantity: number, fraction: string): string {
  const scaled = Math.round(quantity * Number(fraction) * 1000) / 1000
  if (!Number.isFinite(scaled)) throw new ApiError('VALIDATION_ERROR', 'That quantity is not a number.')
  return scaled.toFixed(3)
}

/** Sums base quantities exactly, without letting two of them drift in binary float. */
export function sumBaseQuantities(values: string[]): string {
  const total = values.reduce((sum, value) => sum + Math.round(Number(value) * 1000), 0)
  return (total / 1000).toFixed(3)
}

export type PostStockInput = {
  productId: string
  branchId: string
  /** Signed base units. Positive in, negative out. */
  delta: string
  type: MovementType
  reference: string
  /** Why it happened. A movement row without this is indistinguishable from a mistake. */
  note?: string | null
  staffId?: string | null
}

/**
 * Writes one level change and its ledger row. Must be called inside a transaction.
 *
 * Returns the level after the change, so a caller can report the new on-hand without
 * a second read that could see someone else's concurrent movement.
 *
 * @throws ApiError INSUFFICIENT_STOCK when the change would take the level below zero,
 *         naming the product and what is actually there, because the operator's next
 *         action depends on which of the two it was.
 */
export async function postStock(client: PoolClient, input: PostStockInput): Promise<string> {
  const negative = Number(input.delta) < 0

  const updated = await client.query<{ on_hand: string }>(
    `UPDATE stock_levels
        SET on_hand = on_hand + $3::numeric
      WHERE product_id = $1
        AND branch_id = $2
        AND on_hand + $3::numeric >= 0
      RETURNING on_hand::text`,
    [input.productId, input.branchId, input.delta],
  )

  let onHand = updated.rows[0]?.on_hand

  if (onHand === undefined) {
    if (negative) {
      // Zero rows means either "no row here" or "not enough". The distinction is
      // for the message only; the guard above is what actually decided. Reading it
      // inside the same transaction cannot make the refusal wrong — it can only
      // make the sentence slightly stale.
      const current = await client.query<{ on_hand: string; name: string }>(
        `SELECT COALESCE(sl.on_hand, 0)::text AS on_hand, p.name
           FROM products p
           LEFT JOIN stock_levels sl ON sl.product_id = p.id AND sl.branch_id = $2
          WHERE p.id = $1`,
        [input.productId, input.branchId],
      )
      const row = current.rows[0]
      throw new ApiError(
        'INSUFFICIENT_STOCK',
        `${row?.name ?? 'That product'} has ${row?.on_hand ?? '0'} at this branch — you asked to remove ${Math.abs(Number(input.delta))}.`,
        { details: { productId: input.productId, available: row?.on_hand ?? '0', requested: input.delta } },
      )
    }

    // A positive change on a product this branch has never held: the row does not
    // exist yet. The upsert carries the same non-negative guard so a concurrent
    // negative posting cannot be overwritten by this one.
    const inserted = await client.query<{ on_hand: string }>(
      `INSERT INTO stock_levels (product_id, branch_id, on_hand)
       VALUES ($1, $2, $3::numeric)
       ON CONFLICT (product_id, branch_id) DO UPDATE
          SET on_hand = stock_levels.on_hand + $3::numeric
        WHERE stock_levels.on_hand + $3::numeric >= 0
       RETURNING on_hand::text`,
      [input.productId, input.branchId, input.delta],
    )
    onHand = inserted.rows[0]?.on_hand
    if (onHand === undefined) {
      throw new ApiError('INSUFFICIENT_STOCK', 'That change would take this product below zero.', {
        details: { productId: input.productId, requested: input.delta },
      })
    }
  }

  await client.query(
    `INSERT INTO stock_movements (product_id, branch_id, quantity, type, reference, note, staff_id)
     VALUES ($1, $2, $3::numeric, $4::movement_type, $5, $6, $7)`,
    [
      input.productId,
      input.branchId,
      input.delta,
      input.type,
      input.reference,
      input.note ?? null,
      input.staffId ?? null,
    ],
  )

  return onHand
}

/**
 * The next document number for a family, formatted the way the paper reads:
 * `ADJ-2026-0001`.
 *
 * Allocated by the database (`next_document_number`) because a client-side counter
 * cannot be atomic: two operators saving in the same second read the same maximum
 * and one loses to the unique index *after* the stock has already moved. The year is
 * part of the counter's key so a January does not reissue numbers that are already
 * on a shelf of printed paperwork.
 */
export async function nextReference(
  client: PoolClient,
  prefix: string,
  on: string = new Date().toISOString().slice(0, 10),
): Promise<string> {
  const year = on.slice(0, 4)
  const sequence = await client.query<{ n: string }>('SELECT next_document_number($1) AS n', [
    `${prefix}:${year}`,
  ])
  const number = String(sequence.rows[0]?.n ?? '1').padStart(4, '0')
  return `${prefix}-${year}-${number}`
}

/** Today as `YYYY-MM-DD` in the server's own zone, which is the shop's. */
export function localDay(date: Date = new Date()): string {
  const offset = date.getTimezoneOffset() * 60_000
  return new Date(date.getTime() - offset).toISOString().slice(0, 10)
}
