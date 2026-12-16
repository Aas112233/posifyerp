import 'server-only'

import { z } from 'zod'
import type { PoolClient } from 'pg'
import { query, withTransaction } from '../db/pool'
import { auditIn } from '../audit'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import { ApiError } from '../http/errors'
import type { Principal } from '../security/session'
import type { ProductCreateInput, ProductPatchInput, ProductQuery } from '../contracts/products'

/**
 * The product register, server-side.
 *
 * WHAT THIS OWNS
 *   One list, one detail read, and the two writes a catalog screen makes. Prices and
 *   costs are INPUTS here — unlike a sale, where the server derives them — because the
 *   catalog is precisely the place a shop files what things cost. What no caller may
 *   send is a branch: stock is read at the caller's own branch, taken from the session.
 *
 * WHY `stock` IS A BRANCH FIGURE
 *   The mock summed every branch's row into one number on the product list. A shop with
 *   two tills in two cities cannot restock from a sum, and AGENTS.md is explicit that
 *   on_hand is per branch. The list therefore reports the caller's branch's on-hand in
 *   BASE units, named `stock` so the screen does not rewrite its column — and a chain
 *   total is an inventory report's job, not a list page's.
 *
 * ARRAYS REPLACE, SCALARS PATCH
 *   `units`, `channelPrices` and `thresholds` are replaced wholesale when sent, because
 *   the product form renders the whole grid and submits what it shows. A per-row diff in
 *   the service would be a second copy of the form's state machine; the form is the
 *   author of that grid and the database keeps one transaction's answer to it.
 */

const uuid = z.string().uuid()

const productsCursorSchema = z.object({
  createdAt: z.string().min(1),
  id: uuid,
})

/** Scalar columns reachable by PATCH: key → [column, cast]. Values only — never structure. */
const FIELDS: ReadonlyArray<readonly [string, string, string]> = [
  ['sku', 'sku', ''],
  ['barcode', 'barcode', ''],
  ['name', 'name', ''],
  ['nameAlt', 'name_alt', ''],
  ['description', 'description', ''],
  ['categoryId', 'category_id', '::uuid'],
  ['brandId', 'brand_id', '::uuid'],
  ['unitId', 'unit_id', '::uuid'],
  ['price', 'price', '::numeric'],
  ['cost', 'cost', '::numeric'],
  ['reorderPoint', 'reorder_point', '::numeric'],
  ['saleVatId', 'sale_vat_id', '::uuid'],
  ['purchaseVatId', 'purchase_vat_id', '::uuid'],
  ['status', 'status', '::product_status'],
  ['saleable', 'saleable', ''],
  ['purchasable', 'purchasable', ''],
  ['rawMaterial', 'raw_material', ''],
  ['loyaltyMode', 'loyalty_mode', ''],
  ['loyaltyPoints', 'loyalty_points', '::numeric'],
]

export type ProductSummary = {
  id: string
  sku: string
  barcode: string | null
  name: string
  categoryId: string | null
  categoryName: string | null
  brandId: string | null
  brandName: string | null
  unitName: string | null
  price: string
  cost: string
  /** BASE units at the caller's branch. */
  stock: string
  reorderPoint: string
  status: 'active' | 'archived'
  saleable: boolean
  purchasable: boolean
  rawMaterial: boolean
  createdAt: string
}

type SummaryRow = Omit<ProductSummary, 'createdAt'> & { created_at: Date }

const toSummary = (row: SummaryRow): ProductSummary => ({
  id: row.id,
  sku: row.sku,
  barcode: row.barcode,
  name: row.name,
  categoryId: row.categoryId,
  categoryName: row.categoryName,
  brandId: row.brandId,
  brandName: row.brandName,
  unitName: row.unitName,
  price: row.price,
  cost: row.cost,
  stock: row.stock,
  reorderPoint: row.reorderPoint,
  status: row.status,
  saleable: row.saleable,
  purchasable: row.purchasable,
  rawMaterial: row.rawMaterial,
  createdAt: row.created_at.toISOString(),
})

export async function listProducts(principal: Principal, params: ProductQuery): Promise<CursorPage<ProductSummary>> {
  const cursor = params.cursor ? productsCursorSchema.parse(decodeCursor(params.cursor, productsCursorSchema)) : null

  // Filters are assembled from this fixed list only — a caller supplies values, and
  // values arrive as bind parameters. The name/sku partial match walks the trigram
  // indexes (products_name_trgm_idx in the baseline, sku's in 0010); barcode is exact.
  const where: string[] = ['($1::timestamptz IS NULL OR (p.created_at, p.id) < ($1::timestamptz, $2::uuid))']
  const values: unknown[] = [cursor?.createdAt ?? null, cursor?.id ?? null]
  const at = (v: unknown): string => {
    values.push(v)
    return `$${values.length}`
  }

  if (params.status && params.status !== 'all') where.push(`p.status = ${at(params.status)}::product_status`)
  if (params.categoryId) where.push(`p.category_id = ${at(params.categoryId)}::uuid`)
  if (params.brandId) where.push(`p.brand_id = ${at(params.brandId)}::uuid`)
  if (params.saleable !== undefined) where.push(`p.saleable = ${at(params.saleable)}`)
  if (params.purchasable !== undefined) where.push(`p.purchasable = ${at(params.purchasable)}`)
  if (params.rawMaterial !== undefined) where.push(`p.raw_material = ${at(params.rawMaterial)}`)
  if (params.q) {
    const q = at(`%${params.q}%`)
    const exact = at(params.q)
    where.push(`(p.name ILIKE ${q} OR p.sku ILIKE ${q} OR p.barcode = ${exact})`)
  }
  const branch = at(principal.branchId)

  const fetched = await query<SummaryRow>(
    `SELECT p.id, p.sku, p.barcode, p.name,
            p.category_id AS "categoryId", cat.name AS "categoryName",
            p.brand_id AS "brandId", br.name AS "brandName",
            u.name AS "unitName",
            p.price::text, p.cost::text, p.reorder_point::text AS "reorderPoint",
            p.status, p.saleable, p.purchasable, p.raw_material AS "rawMaterial",
            COALESCE(sl.on_hand, 0)::text AS stock,
            p.created_at
       FROM products p
       LEFT JOIN categories cat ON cat.id = p.category_id
       LEFT JOIN brands br ON br.id = p.brand_id
       LEFT JOIN units u ON u.id = p.unit_id
       LEFT JOIN stock_levels sl ON sl.product_id = p.id AND sl.branch_id = ${branch}
      WHERE ${where.join(' AND ')}
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT ${at(params.limit + 1)}`,
    values,
  )

  return toCursorPage(fetched.rows.map(toSummary), params.limit, (row) => encodeCursor({ createdAt: row.createdAt, id: row.id }))
}

export type ProductDetail = ProductSummary & {
  nameAlt: string | null
  description: string | null
  unitId: string | null
  saleVatId: string | null
  purchaseVatId: string | null
  saleVatName: string | null
  saleVatRate: string | null
  purchaseVatName: string | null
  purchaseVatRate: string | null
  loyaltyMode: 'default' | 'fixed' | 'none'
  loyaltyPoints: string
  units: ProductUnitDto[]
  channelPrices: ChannelPriceDto[]
  thresholds: ThresholdDto[]
}

export type ProductUnitDto = {
  unitId: string
  unitName: string
  unitCode: string
  fraction: string
  barcode: string | null
  altBarcodes: string[]
  costPrice: string
}

export type ChannelPriceDto = { channelCode: string; unitId: string; price: string; discount: string }
export type ThresholdDto = { unitId: string; min: string; max: string | null; reorderAlert: string | null }

type DetailRow = Record<string, unknown>

function toDetail(row: DetailRow): ProductDetail {
  return {
    id: row.id as string,
    sku: row.sku as string,
    barcode: (row.barcode as string | null) ?? null,
    name: row.name as string,
    nameAlt: (row.name_alt as string | null) ?? null,
    description: (row.description as string | null) ?? null,
    categoryId: (row.categoryId as string | null) ?? null,
    categoryName: (row.categoryName as string | null) ?? null,
    brandId: (row.brandId as string | null) ?? null,
    brandName: (row.brandName as string | null) ?? null,
    unitId: (row.unitId as string | null) ?? null,
    unitName: (row.unitName as string | null) ?? null,
    price: row.price as string,
    cost: row.cost as string,
    reorderPoint: row.reorderPoint as string,
    saleVatId: (row.saleVatId as string | null) ?? null,
    purchaseVatId: (row.purchaseVatId as string | null) ?? null,
    saleVatName: (row.saleVatName as string | null) ?? null,
    saleVatRate: (row.saleVatRate as string | null) ?? null,
    purchaseVatName: (row.purchaseVatName as string | null) ?? null,
    purchaseVatRate: (row.purchaseVatRate as string | null) ?? null,
    loyaltyMode: row.loyaltyMode as ProductDetail['loyaltyMode'],
    loyaltyPoints: row.loyaltyPoints as string,
    status: row.status as ProductDetail['status'],
    saleable: row.saleable as boolean,
    purchasable: row.purchasable as boolean,
    rawMaterial: row.rawMaterial as boolean,
    stock: row.stock as string,
    createdAt: (row.created_at as Date).toISOString(),
    units: (row.units as ProductUnitDto[] | null) ?? [],
    channelPrices: (row.channelPrices as ChannelPriceDto[] | null) ?? [],
    thresholds: (row.thresholds as ThresholdDto[] | null) ?? [],
  }
}

const DETAIL_SELECT = `
  SELECT p.id, p.sku, p.barcode, p.name, p.name_alt, p.description,
         p.category_id AS "categoryId", cat.name AS "categoryName",
         p.brand_id AS "brandId", br.name AS "brandName",
         p.unit_id AS "unitId", u.name AS "unitName",
         p.price::text, p.cost::text, p.reorder_point::text AS "reorderPoint",
         p.sale_vat_id AS "saleVatId", svat.name AS "saleVatName", svat.rate::text AS "saleVatRate",
         p.purchase_vat_id AS "purchaseVatId", pvat.name AS "purchaseVatName", pvat.rate::text AS "purchaseVatRate",
         p.loyalty_mode AS "loyaltyMode", p.loyalty_points::text AS "loyaltyPoints",
         p.status, p.saleable, p.purchasable, p.raw_material AS "rawMaterial",
         COALESCE(sl.on_hand, 0)::text AS stock,
         p.created_at,
         pu.rows AS units,
         cp.rows AS "channelPrices",
         th.rows AS thresholds
    FROM products p
    LEFT JOIN categories cat ON cat.id = p.category_id
    LEFT JOIN brands br ON br.id = p.brand_id
    LEFT JOIN units u ON u.id = p.unit_id
    LEFT JOIN vat_types svat ON svat.id = p.sale_vat_id
    LEFT JOIN vat_types pvat ON pvat.id = p.purchase_vat_id
    LEFT JOIN stock_levels sl ON sl.product_id = p.id AND sl.branch_id = $2
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object(
               'unitId', pu.unit_id, 'unitName', un.name, 'unitCode', un.abbreviation,
               'fraction', pu.fraction::text, 'barcode', pu.barcode,
               'altBarcodes', pu.alt_barcodes, 'costPrice', pu.cost_price::text
             ) ORDER BY un.name) AS rows
        FROM product_units pu JOIN units un ON un.id = pu.unit_id
       WHERE pu.product_id = p.id
    ) pu ON true
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object(
               'channelCode', pcp.channel_code, 'unitId', pcp.unit_id,
               'price', pcp.price::text, 'discount', pcp.discount::text
             ) ORDER BY pcp.channel_code) AS rows
        FROM product_channel_prices pcp
       WHERE pcp.product_id = p.id
    ) cp ON true
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object(
               'unitId', pt.unit_id, 'min', pt.min::text,
               'max', pt.max::text, 'reorderAlert', pt.reorder_alert::text
             ) ORDER BY pt.unit_id) AS rows
        FROM product_thresholds pt
       WHERE pt.product_id = p.id
    ) th ON true`

export async function getProduct(principal: Principal, productId: string): Promise<ProductDetail> {
  const rows = await query<DetailRow>(`${DETAIL_SELECT} WHERE p.id = $1`, [productId, principal.branchId])
  const row = rows.rows[0]
  if (!row) throw new ApiError('NOT_FOUND', 'That product is not in the catalog.')
  return toDetail(row)
}

export async function createProduct(principal: Principal, input: ProductCreateInput): Promise<ProductDetail> {
  return withTransaction(async (client) => {
    const inserted = await client
      .query<{ id: string }>(
        `INSERT INTO products (sku, barcode, name, name_alt, description, category_id, brand_id, unit_id,
                              price, cost, reorder_point, sale_vat_id, purchase_vat_id,
                              loyalty_mode, loyalty_points, status, saleable, purchasable, raw_material)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
                 $9::numeric, $10::numeric, $11::numeric, $12, $13,
                 $14, $15::numeric, $16::product_status, $17, $18, $19)
         RETURNING id`,
        [
          input.sku,
          input.barcode ?? null,
          input.name,
          input.nameAlt ?? null,
          input.description ?? null,
          input.categoryId ?? null,
          input.brandId ?? null,
          input.unitId ?? null,
          input.price,
          input.cost,
          input.reorderPoint,
          input.saleVatId ?? null,
          input.purchaseVatId ?? null,
          input.loyaltyMode,
          input.loyaltyPoints,
          input.status,
          input.saleable ?? true,
          input.purchasable ?? true,
          input.rawMaterial ?? false,
        ],
      )
      .catch((error) => {
        throw catalogRefusal(error)
      })

    const id = inserted.rows[0].id
    await writeNested(client, id, input.units, input.channelPrices, input.thresholds)
    await auditIn(client, {
      staffId: principal.staffId,
      action: 'product.created',
      target: `product:${id}`,
      metadata: { sku: input.sku, name: input.name },
    })
    const detail = await client.query<DetailRow>(`${DETAIL_SELECT} WHERE p.id = $1`, [id, principal.branchId])
    return toDetail(detail.rows[0])
  })
}

export async function updateProduct(principal: Principal, productId: string, patch: ProductPatchInput): Promise<ProductDetail> {
  const keys = Object.keys(patch)
  if (keys.length === 0) throw new ApiError('VALIDATION_ERROR', 'Send at least one field to change.')

  return withTransaction(async (client) => {
    const before = await client.query<{ unit_id: string | null; has_stock: boolean }>(
      `SELECT p.unit_id,
              EXISTS (SELECT 1 FROM stock_levels sl WHERE sl.product_id = p.id AND sl.on_hand <> 0)
                OR EXISTS (SELECT 1 FROM stock_movements sm WHERE sm.product_id = p.id) AS has_stock
         FROM products p WHERE p.id = $1`,
      [productId],
    )
    const existing = before.rows[0]
    if (!existing) throw new ApiError('NOT_FOUND', 'That product is not in the catalog.')

    // AGENTS.md, Units: the base unit is immutable once stock exists. on_hand is a count
    // OF that unit, so re-pointing unit_id relabels history instead of converting it.
    if (patch.unitId !== undefined && patch.unitId !== existing.unit_id && existing.has_stock) {
      throw new ApiError(
        'CONFLICT',
        'This product has stock on hand, so its base unit cannot change. The honest moves are a new product or an explicit conversion document.',
      )
    }

    const sets: string[] = []
    const values: unknown[] = []
    for (const [key, column, cast] of FIELDS) {
      if (!keys.includes(key)) continue
      values.push(patch[key as keyof ProductPatchInput] ?? null)
      sets.push(`${column} = $${values.length}${cast}`)
    }
    values.push(productId)
    const updated = await client
      .query(`UPDATE products SET ${sets.join(', ')} WHERE id = $${values.length}`, values)
      .catch((error) => {
        throw catalogRefusal(error)
      })
    if (!updated.rowCount) throw new ApiError('NOT_FOUND', 'That product is not in the catalog.')

    await writeNested(client, productId, patch.units, patch.channelPrices, patch.thresholds)
    await auditIn(client, {
      staffId: principal.staffId,
      action: 'product.updated',
      target: `product:${productId}`,
      metadata: { fields: keys },
    })
    const detail = await client.query<DetailRow>(`${DETAIL_SELECT} WHERE p.id = $1`, [productId, principal.branchId])
    return toDetail(detail.rows[0])
  })
}

type UnitRow = NonNullable<ProductCreateInput['units'][number]>
type ChannelRow = NonNullable<ProductCreateInput['channelPrices'][number]>
type ThresholdRow = NonNullable<ProductCreateInput['thresholds'][number]>

/**
 * `undefined` = leave the grid alone; an array = it IS the new grid. The delete-then-insert
 * runs inside the caller's transaction, so a rejected second insert cannot leave a product
 * with half its units missing — the same all-or-nothing rule as the sale.
 */
async function writeNested(
  client: PoolClient,
  productId: string,
  units: UnitRow[] | undefined,
  channelPrices: ChannelRow[] | undefined,
  thresholds: ThresholdRow[] | undefined,
): Promise<void> {
  if (units) {
    await client.query('DELETE FROM product_units WHERE product_id = $1', [productId])
    for (const row of units) {
      await client
        .query(
          `INSERT INTO product_units (product_id, unit_id, fraction, barcode, alt_barcodes, cost_price)
           VALUES ($1, $2, $3::numeric, $4, $5, COALESCE($6::numeric, 0))`,
          [productId, row.unitId, row.fraction, row.barcode ?? null, row.altBarcodes, row.costPrice ?? null],
        )
        .catch((error) => {
          throw nestedRefusal(error, 'unit')
        })
    }
  }
  if (channelPrices) {
    await client.query('DELETE FROM product_channel_prices WHERE product_id = $1', [productId])
    for (const row of channelPrices) {
      await client
        .query(
          `INSERT INTO product_channel_prices (product_id, channel_code, unit_id, price, discount)
           VALUES ($1, $2, $3, $4::numeric, $5::numeric)`,
          [productId, row.channelCode, row.unitId, row.price, row.discount],
        )
        .catch((error) => {
          throw nestedRefusal(error, 'channel price')
        })
    }
  }
  if (thresholds) {
    await client.query('DELETE FROM product_thresholds WHERE product_id = $1', [productId])
    for (const row of thresholds) {
      await client
        .query(
          `INSERT INTO product_thresholds (product_id, unit_id, min, max, reorder_alert)
           VALUES ($1, $2, $3::numeric, $4::numeric, $5::numeric)`,
          [productId, row.unitId, row.min, row.max ?? null, row.reorderAlert ?? null],
        )
        .catch((error) => {
          throw nestedRefusal(error, 'threshold')
        })
    }
  }
}

/**
 * Catalog refusals, in the words a form can show.
 *
 * `products_sku_key` and `products_barcode_key` are the collisions a catalog form hits
 * daily — two shops file the same barcode differently, one clerk retypes an existing sku.
 * Both arrive as 23505 here and both must say WHICH key clashed; "a duplicate exists"
 * sends someone hunting the wrong column.
 */
function catalogRefusal(error: unknown): unknown {
  const pg = error as { code?: string; constraint?: string }
  if (pg.code === '23505') {
    if (pg.constraint === 'products_sku_key') return new ApiError('CONFLICT', 'Another product already uses that SKU. Two products on one SKU cannot be counted apart.')
    if (pg.constraint === 'products_barcode_key') return new ApiError('CONFLICT', 'Another product already carries that barcode. The scanner picks one of them at random.')
    return new ApiError('CONFLICT', 'That value clashes with an existing catalog row.')
  }
  if (pg.code === '23503') {
    return new ApiError('VALIDATION_ERROR', 'One of the categories, brands, units or VAT types named here does not exist. Reload the form masters and try again.')
  }
  if (pg.code === '23514' && pg.constraint === 'products_fixed_loyalty_needs_points') {
    return new ApiError('VALIDATION_ERROR', 'A fixed loyalty override needs points above zero — otherwise it means "none".')
  }
  return error
}

function nestedRefusal(error: unknown, kind: string): unknown {
  const pg = error as { code?: string }
  if (pg.code === '23505') return new ApiError('CONFLICT', `That ${kind} grid repeats a row. Each unit — and each unit per channel — appears once.`)
  if (pg.code === '23503') return new ApiError('VALIDATION_ERROR', `A ${kind} row names a unit or channel that does not exist. Reload the form masters and try again.`)
  if (pg.code === '23514') return new ApiError('VALIDATION_ERROR', `A ${kind} row holds a value the database refuses — check fractions, prices and percentages.`)
  return error
}
