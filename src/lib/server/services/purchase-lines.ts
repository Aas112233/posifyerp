import type { PoolClient } from 'pg'
import { ApiError } from '../http/errors'
import { resolveUnit, toBaseQuantity } from './stock'

// Lines, units and prices: the part every purchasing document shares.
//
// WHY THIS IS A SEPARATE MODULE
//   An order, an invoice and a return all describe the same thing — a quantity of a product in the
//   unit the paper uses, at a cost — and they all have to refuse it the same way. The last thing
//   this domain needs is three slightly different answers to "can this product be bought at all",
//   one of which lets an archived row through. `stock.ts` is the same idea for movements.
//
// THE CONVERSION HAPPENS ONCE, HERE, ON THE WAY IN
//   `toBaseQuantity` is the only multiplication a quantity ever gets (AGENTS.md → Units). The
//   caller stores the typed quantity, the base quantity and the unit snapshot on the line, so a
//   reprint of a two-year-old delivery still shows "2 Carton ×24" after the carton has been
//   re-specified, and nothing downstream divides to find out what arrived.
//
// NO MONEY IS COMPUTED HERE
//   A cost is passed through as the decimal string the client sent. Quantity × cost happens in
//   `numeric` in SQL, because `20.00 ÷ 24` never terminates and the sum of a document's lines has
//   to be the number the paper shows (AGENTS.md → Money). JavaScript never sees a payable figure.

/** A line exactly as the boundary received it: the typed quantity, the chosen unit, the price. */
export type TypedPurchaseLine = {
  productId: string
  quantity: number
  unitId?: string | null
  /** Decimal string, or absent when the document takes its price from somewhere else. */
  unitCost?: string
}

/** A line the documents can be built from: base units plus the snapshot the paper needs. */
export type PreparedPurchaseLine = {
  productId: string
  /** The quantity as typed, in `unitName`. What the paper and the total are about. */
  quantity: string
  /** Base units. What the stock ledger posts. */
  quantityBase: string
  unitId: string | null
  unitName: string | null
  fraction: string
  baseUnitName: string | null
  /** Null when the caller has no price for the line; the returns path prices from the invoice. */
  unitCost: string | null
}

/**
 * A quantity the columns can hold without rounding it.
 *
 * `numeric(14,3)` would silently round 1.2345 to 1.234, and a document whose stored line disagrees
 * with the figure the operator typed is the kind of small, systematic wrong that is only ever
 * noticed in a stock count two years later.
 */
export function assertStorableQuantity(quantity: number): string {
  if (!Number.isFinite(quantity) || Math.round(quantity * 1000) !== quantity * 1000) {
    throw new ApiError('VALIDATION_ERROR', 'A quantity can have at most three decimal places.')
  }
  return quantity.toFixed(3)
}

/**
 * Resolves every line's unit, converts to base units, and refuses the whole document up front when
 * a product cannot be bought.
 *
 * The purchasability check is aggregated so the refusal names every offending line rather than
 * whichever was looked at first — the same reason the transfer writer counts the origin's stock per
 * product instead of per line.
 *
 * `purpose` decides nothing today but is part of the signature deliberately: the picker's rule
 * (`lib/data/product-search.ts`) is that a purchase line needs `purchasable`, and a raw-material or
 * output product reaches stock through a different document. When that distinction arrives it
 * arrives here, in one place, rather than in whichever endpoint was edited last.
 */
export async function preparePurchaseLines(
  client: PoolClient,
  lines: TypedPurchaseLine[],
  options: { withCost: true },
): Promise<PreparedPurchaseLine[]>
export async function preparePurchaseLines(
  client: PoolClient,
  lines: TypedPurchaseLine[],
  options: { withCost: false },
): Promise<PreparedPurchaseLine[]>
export async function preparePurchaseLines(
  client: PoolClient,
  lines: TypedPurchaseLine[],
  options: { withCost: boolean },
): Promise<PreparedPurchaseLine[]> {
  const prepared: PreparedPurchaseLine[] = []

  for (const line of lines) {
    const unit = await resolveUnit(client, line.productId, line.unitId)
    const quantity = assertStorableQuantity(line.quantity)
    const unitCost = line.unitCost ?? null
    if (options.withCost && unitCost === null) {
      // Unreachable through the contracts, which require a cost on every priced line. It is here
      // because a future caller that forgot it would otherwise write a delivery worth nothing.
      throw new ApiError('VALIDATION_ERROR', 'Every line of this document needs a unit cost.')
    }
    prepared.push({
      productId: line.productId,
      quantity,
      quantityBase: toBaseQuantity(line.quantity, unit.fraction),
      unitId: unit.unitId,
      unitName: unit.unitName,
      fraction: unit.fraction,
      baseUnitName: unit.baseUnitName,
      unitCost,
    })
  }

  await assertPurchasable(client, prepared.map((line) => line.productId))
  return prepared
}

/**
 * Buys only what the catalog says can be bought, and says so by name.
 *
 * `purchasable` is the flag the picker already filters on, and `status` keeps an archived product
 * out of new documents. Neither is decoration: an order line for a product nobody stocks is a
 * payable for goods that will never arrive, and an invoice line for one puts stock on a shelf under
 * a label that no longer has a home in the catalogue.
 */
async function assertPurchasable(client: PoolClient, productIds: string[]): Promise<void> {
  const rows = await client.query<{ id: string; name: string; sku: string; purchasable: boolean; status: string }>(
    `SELECT id, name, sku, purchasable, status::text FROM products WHERE id = ANY($1::uuid[])`,
    [[...new Set(productIds)]],
  )
  const found = new Map(rows.rows.map((row) => [row.id, row]))

  const problems = [...new Set(productIds)].flatMap((id) => {
    const product = found.get(id)
    if (!product) return ['one of those products is not in the catalog']
    if (product.status !== 'active') return [`${product.name} (${product.sku}) is archived`]
    if (!product.purchasable) return [`${product.name} (${product.sku}) is not purchasable`]
    return []
  })

  if (problems.length) {
    throw new ApiError('VALIDATION_ERROR', `This document cannot include ${problems.join('; ')}.`, {
      details: { problems },
    })
  }
}
