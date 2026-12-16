import 'server-only'

import type { QueryResultRow } from 'pg'
import { query, withTransaction } from '../db/pool'
import { auditIn } from '../audit'
import { ApiError } from '../http/errors'
import type { Principal } from '../security/session'
import type {
  BrandCreateInput,
  BrandPatchInput,
  CategoryCreateInput,
  CategoryPatchInput,
  PriceChannelCreateInput,
  PriceChannelPatchInput,
  UnitCreateInput,
  UnitPatchInput,
  VatTypeCreateInput,
  VatTypePatchInput,
} from '../contracts/catalog'

/**
 * The masters the catalog joins to: units, categories, brands, VAT types, price channels.
 *
 * The rule these reads and writes share is that a master row is a WORD other rows live
 * by, so nothing here deletes what is still referenced. The FK will refuse regardless;
 * translating that refusal into "3 products still sell in Carton" is the difference
 * between an operator retrying forever and an operator understanding the block. Deletes
 * are also why productCount ships with every list — the screen shows the block before
 * the button is pressed, which is what `getUsages` does on the mock side today.
 *
 * The price channel is the exception with a stricter rule: its code sits on past sales
 * and on product rows, so a channel is retired, never removed — void is not delete, and
 * a list nobody can resolve is a report that cannot be reproduced.
 */

// ---------------------------------------------------------------------------
// Units
// ---------------------------------------------------------------------------

export type UnitDto = {
  id: string
  name: string
  abbreviation: string
  isBase: boolean
  defaultFraction: string | null
  /** Products holding this unit as a pack row or as their base unit. Deletion guard and usage text. */
  productCount: number
}

const SELECT_UNITS = `
  SELECT u.id, u.name, u.abbreviation, u.is_base AS "isBase", u.default_fraction::text AS "defaultFraction",
         (
           SELECT count(*)::int
             FROM products p
            WHERE p.unit_id = u.id
               OR EXISTS (SELECT 1 FROM product_units pu WHERE pu.unit_id = u.id AND pu.product_id = p.id)
         ) AS "productCount"
    FROM units u
   ORDER BY u.name, u.id`

export async function listUnits(): Promise<UnitDto[]> {
  const rows = await query<UnitDto>(SELECT_UNITS)
  return rows.rows
}

export async function createUnit(principal: Principal, input: UnitCreateInput): Promise<UnitDto> {
  return withTransaction(async (client) => {
    const inserted = await client
      .query<{ id: string }>(
        `INSERT INTO units (name, abbreviation, is_base, default_fraction)
         VALUES ($1, $2, $3, COALESCE($4::numeric, CASE WHEN $3 THEN 1 END))
         RETURNING id`,
        [input.name, input.abbreviation, input.isBase, input.defaultFraction ?? null],
      )
      .catch((error) => {
        throw masterRefusal(error, 'unit')
      })
    await auditIn(client, {
      staffId: principal.staffId,
      action: 'unit.created',
      target: `unit:${inserted.rows[0].id}`,
      metadata: { name: input.name, abbreviation: input.abbreviation },
    })
    const one = await client.query<UnitDto>('SELECT * FROM (' + SELECT_UNITS + ') t WHERE id = $1', [inserted.rows[0].id])
    return one.rows[0]
  })
}

export async function updateUnit(principal: Principal, unitId: string, patch: UnitPatchInput): Promise<UnitDto> {
  return withTransaction(async (client) => {
    const current = await client.query<{ is_base: boolean; in_use: string }>(
      `SELECT u.is_base,
              (SELECT count(*)::text FROM product_units pu WHERE pu.unit_id = u.id) +
              (SELECT count(*)::text FROM products p WHERE p.unit_id = u.id) AS in_use
         FROM units u WHERE u.id = $1`,
      [unitId],
    )
    const row = current.rows[0]
    if (!row) throw new ApiError('NOT_FOUND', 'There is no unit with that id.')

    // A base unit with stock counts against it is a label on existing quantities
    // (AGENTS.md, Units): re-typing it renames history rather than converting it.
    if (patch.isBase !== undefined && patch.isBase !== row.is_base && Number(row.in_use) > 0) {
      throw new ApiError(
        'CONFLICT',
        'Products already count stock in this unit, so its base flag cannot move. A real re-base is a new unit and a conversion document.',
      )
    }

    const updated = await client
      .query(
        `UPDATE units
            SET name = COALESCE($2, name),
                abbreviation = COALESCE($3, abbreviation),
                is_base = COALESCE($4, is_base),
                default_fraction = COALESCE($5::numeric, default_fraction)
          WHERE id = $1`,
        [unitId, patch.name ?? null, patch.abbreviation ?? null, patch.isBase ?? null, patch.defaultFraction ?? null],
      )
      .catch((error) => {
        throw masterRefusal(error, 'unit')
      })
    if (!updated.rowCount) throw new ApiError('NOT_FOUND', 'There is no unit with that id.')
    await auditIn(client, {
      staffId: principal.staffId,
      action: 'unit.updated',
      target: `unit:${unitId}`,
      metadata: patch,
    })
    const one = await client.query<UnitDto>('SELECT * FROM (' + SELECT_UNITS + ') t WHERE id = $1', [unitId])
    return one.rows[0]
  })
}

/**
 * Deleting a unit that a product still packs in is refused by the FK; the refusal is
 * worth wording because "Carton" being untouchable is surprising unless the message says
 * which products hold it.
 */
export async function deleteUnit(principal: Principal, unitId: string): Promise<{ id: string }> {
  return withTransaction(async (client) => {
    const used = await client.query<{ products: string }>(
      `SELECT (
         SELECT count(*) FROM products WHERE unit_id = $1
           OR id IN (SELECT product_id FROM product_units WHERE unit_id = $1)
       )::text AS products`,
      [unitId],
    )
    if (Number(used.rows[0].products) > 0) {
      throw new ApiError('CONFLICT', `${used.rows[0].products} products still use this unit. Remove it from them first.`)
    }
    const removed = await client.query('DELETE FROM units WHERE id = $1', [unitId])
    if (!removed.rowCount) throw new ApiError('NOT_FOUND', 'There is no unit with that id.')
    await auditIn(client, { staffId: principal.staffId, action: 'unit.deleted', target: `unit:${unitId}` })
    return { id: unitId }
  })
}

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

export type CategoryDto = {
  id: string
  name: string
  parentId: string | null
  parentName: string | null
  productCount: number
}

const SELECT_CATEGORIES = `
  SELECT c.id, c.name, c.parent_id AS "parentId", parent.name AS "parentName",
         (SELECT count(*)::int FROM products p WHERE p.category_id = c.id) AS "productCount"
    FROM categories c
    LEFT JOIN categories parent ON parent.id = c.parent_id
   ORDER BY c.name, c.id`

export async function listCategories(): Promise<CategoryDto[]> {
  const rows = await query<CategoryDto>(SELECT_CATEGORIES)
  return rows.rows
}

export async function createCategory(principal: Principal, input: CategoryCreateInput): Promise<CategoryDto> {
  return insertMaster(
    principal,
    'INSERT INTO categories (name, parent_id) VALUES ($1, $2) RETURNING id',
    [input.name, input.parentId ?? null],
    SELECT_CATEGORIES,
    'category',
    { name: input.name },
  )
}

export async function updateCategory(principal: Principal, id: string, patch: CategoryPatchInput): Promise<CategoryDto> {
  return withTransaction(async (client) => {
    if (patch.parentId && patch.parentId === id) {
      throw new ApiError('VALIDATION_ERROR', 'A category cannot be its own parent.')
    }
    if (patch.parentId) {
      // Re-parenting under one's own descendant would silently create a tree the screens
      // walk forever. Walking up from the proposed parent is one indexed read per hop and
      // category trees are shallow; a cycle is a write-time bug, so it is a write-time check.
      const cycle = await client.query<{ found: string | null }>(
        `WITH RECURSIVE up AS (
           SELECT id, parent_id, 1 AS depth FROM categories WHERE id = $2
           UNION ALL
           SELECT c.id, c.parent_id, u.depth + 1 FROM categories c JOIN up u ON c.id = u.parent_id WHERE u.depth < 50
         )
         SELECT (SELECT id FROM up WHERE id = $1)::text AS found`,
        [id, patch.parentId],
      )
      if (cycle.rows[0].found) {
        throw new ApiError('VALIDATION_ERROR', 'That would put a category inside itself. Pick a parent that is not one of its own sub-categories.')
      }
    }
    // `parentId` omitted means "keep it"; explicit null means "make it top level" — COALESCE
    // cannot tell those apart, hence the sentinel.
    const updated = await client.query(
      `UPDATE categories
          SET name = COALESCE($2, name),
              parent_id = CASE WHEN $3::boolean THEN $4::uuid ELSE parent_id END
        WHERE id = $1`,
      [id, patch.name ?? null, patch.parentId !== undefined, patch.parentId ?? null],
    )
    if (!updated.rowCount) throw new ApiError('NOT_FOUND', 'There is no category with that id.')
    await auditIn(client, { staffId: principal.staffId, action: 'category.updated', target: `category:${id}`, metadata: patch })
    const one = await client.query<CategoryDto>('SELECT * FROM (' + SELECT_CATEGORIES + ') t WHERE id = $1', [id])
    return one.rows[0]
  })
}

export async function deleteCategory(principal: Principal, id: string): Promise<{ id: string }> {
  return deleteGuarded(principal, id, 'categories', 'category', `
    SELECT (SELECT count(*) FROM products WHERE category_id = $1)
         + (SELECT count(*) FROM categories WHERE parent_id = $1) AS uses`, 'products or sub-categories still hang off it')
}

// ---------------------------------------------------------------------------
// Brands
// ---------------------------------------------------------------------------

export type BrandDto = {
  id: string
  name: string
  productCount: number
}

const SELECT_BRANDS = `
  SELECT b.id, b.name, (SELECT count(*)::int FROM products p WHERE p.brand_id = b.id) AS "productCount"
    FROM brands b
   ORDER BY b.name, b.id`

export async function listBrands(): Promise<BrandDto[]> {
  const rows = await query<BrandDto>(SELECT_BRANDS)
  return rows.rows
}

export async function createBrand(principal: Principal, input: BrandCreateInput): Promise<BrandDto> {
  return insertMaster(principal, 'INSERT INTO brands (name) VALUES ($1) RETURNING id', [input.name], SELECT_BRANDS, 'brand', { name: input.name })
}

export async function updateBrand(principal: Principal, id: string, patch: BrandPatchInput): Promise<BrandDto> {
  return withTransaction(async (client) => {
    const updated = await client.query('UPDATE brands SET name = $2 WHERE id = $1', [id, patch.name])
    if (!updated.rowCount) throw new ApiError('NOT_FOUND', 'There is no brand with that id.')
    await auditIn(client, { staffId: principal.staffId, action: 'brand.updated', target: `brand:${id}`, metadata: patch })
    const one = await client.query<BrandDto>('SELECT * FROM (' + SELECT_BRANDS + ') t WHERE id = $1', [id])
    return one.rows[0]
  })
}

export async function deleteBrand(principal: Principal, id: string): Promise<{ id: string }> {
  return deleteGuarded(principal, id, 'brands', 'brand', 'SELECT (SELECT count(*) FROM products WHERE brand_id = $1) AS uses', 'products still carry it')
}

// ---------------------------------------------------------------------------
// VAT types — the one master every tax picker reads
// ---------------------------------------------------------------------------

export type VatTypeDto = {
  id: string
  name: string
  rate: string
  kind: 'sale' | 'purchase' | 'both'
  note: string | null
}

const SELECT_VAT_TYPES = `
  SELECT v.id, v.name, v.rate::text, v.kind, v.note
    FROM vat_types v
   ORDER BY v.kind, v.name, v.id`

export async function listVatTypes(): Promise<VatTypeDto[]> {
  const rows = await query<VatTypeDto>(SELECT_VAT_TYPES)
  return rows.rows
}

export async function createVatType(principal: Principal, input: VatTypeCreateInput): Promise<VatTypeDto> {
  return withTransaction(async (client) => {
    const inserted = await client
      .query<{ id: string }>('INSERT INTO vat_types (name, rate, kind, note) VALUES ($1, $2::numeric, $3, $4) RETURNING id', [
        input.name,
        input.rate,
        input.kind,
        input.note ?? null,
      ])
      .catch((error) => {
        throw masterRefusal(error, 'VAT type')
      })
    await auditIn(client, {
      staffId: principal.staffId,
      action: 'vat_type.created',
      target: `vat_type:${inserted.rows[0].id}`,
      metadata: { name: input.name, rate: input.rate, kind: input.kind },
    })
    const one = await client.query<VatTypeDto>('SELECT * FROM (' + SELECT_VAT_TYPES + ') t WHERE id = $1', [inserted.rows[0].id])
    return one.rows[0]
  })
}

/**
 * Editing a rate edits what every NEW document will tax at; documents already issued keep
 * their snapshot (the shared-VAT rule), which is exactly why the edit is allowed in place.
 * Changing `kind` away from what products use is caught by the same logic as deletion: a
 * product bought under a "purchase" type cannot be left pointing at a sale-only row.
 */
export async function updateVatType(principal: Principal, id: string, patch: VatTypePatchInput): Promise<VatTypeDto> {
  return withTransaction(async (client) => {
    if (patch.kind !== undefined) {
      const clash = await client.query<{ sale: string; purchase: string }>(
        `SELECT (SELECT count(*) FROM products WHERE sale_vat_id = $1)::text AS sale,
                (SELECT count(*) FROM products WHERE purchase_vat_id = $1)::text AS purchase`,
        [id],
      )
      const { sale, purchase } = clash.rows[0]
      const wanted = patch.kind
      if (wanted !== 'both' && ((wanted === 'sale' && Number(purchase) > 0) || (wanted === 'purchase' && Number(sale) > 0))) {
        throw new ApiError(
          'CONFLICT',
          'Products are already filed under this type on the side you are removing. Add a second type for that side instead of rewriting this one.',
        )
      }
    }
    const updated = await client.query(
      `UPDATE vat_types
          SET name = COALESCE($2, name),
              rate = COALESCE($3::numeric, rate),
              kind = COALESCE($4, kind),
              note = COALESCE($5, note)
        WHERE id = $1`,
      [id, patch.name ?? null, patch.rate ?? null, patch.kind ?? null, patch.note ?? null],
    )
    if (!updated.rowCount) throw new ApiError('NOT_FOUND', 'There is no VAT type with that id.')
    await auditIn(client, { staffId: principal.staffId, action: 'vat_type.updated', target: `vat_type:${id}`, metadata: patch })
    const one = await client.query<VatTypeDto>('SELECT * FROM (' + SELECT_VAT_TYPES + ') t WHERE id = $1', [id])
    return one.rows[0]
  })
}

export async function deleteVatType(principal: Principal, id: string): Promise<{ id: string }> {
  return deleteGuarded(
    principal,
    id,
    'vat_types',
    'VAT type',
    `SELECT (SELECT count(*) FROM products WHERE sale_vat_id = $1 OR purchase_vat_id = $1) AS uses`,
    'products are filed under it',
  )
}

// ---------------------------------------------------------------------------
// Price channels
// ---------------------------------------------------------------------------

export type PriceChannelDto = {
  id: string
  code: string
  name: string
  note: string | null
  isDefault: boolean
  status: 'active' | 'archived'
  /** Products priced in this list — what the price-channels screen derives today. */
  pricedProducts: number
}

const SELECT_CHANNELS = `
  SELECT pc.id, pc.code, pc.name, pc.note, pc.is_default AS "isDefault", pc.status,
         (SELECT count(DISTINCT pcp.product_id)::int FROM product_channel_prices pcp WHERE pcp.channel_code = pc.code) AS "pricedProducts"
    FROM price_channels pc
   ORDER BY pc.is_default DESC, pc.name, pc.id`

export async function listPriceChannels(): Promise<PriceChannelDto[]> {
  const rows = await query<PriceChannelDto>(SELECT_CHANNELS)
  return rows.rows
}

/**
 * Creating with `isDefault` DEMOTES the old shelf channel in the same transaction rather
 * than trusting the caller to do two edits: "which channel is the shelf" cannot ever be
 * two answers, and `price_channels_one_default_idx` is the backstop, not the UX.
 */
export async function createPriceChannel(principal: Principal, input: PriceChannelCreateInput): Promise<PriceChannelDto> {
  return withTransaction(async (client) => {
    if (input.isDefault) await client.query("UPDATE price_channels SET is_default = false WHERE is_default")
    const inserted = await client
      .query<{ id: string }>(
        'INSERT INTO price_channels (code, name, note, is_default) VALUES ($1, $2, $3, $4) RETURNING id',
        [input.code, input.name, input.note ?? null, input.isDefault],
      )
      .catch((error) => {
        throw masterRefusal(error, 'price channel')
      })
    await auditIn(client, {
      staffId: principal.staffId,
      action: 'price_channel.created',
      target: `price_channel:${inserted.rows[0].id}`,
      metadata: { code: input.code, name: input.name, isDefault: input.isDefault },
    })
    const one = await client.query<PriceChannelDto>('SELECT * FROM (' + SELECT_CHANNELS + ') t WHERE id = $1', [inserted.rows[0].id])
    return one.rows[0]
  })
}

export async function updatePriceChannel(principal: Principal, id: string, patch: PriceChannelPatchInput): Promise<PriceChannelDto> {
  return withTransaction(async (client) => {
    const updated = await client.query(
      `UPDATE price_channels
          SET name = COALESCE($2, name),
              note = COALESCE($3, note),
              status = COALESCE($4, status),
              archived_at = CASE WHEN $4 = 'archived' AND archived_at IS NULL THEN now() ELSE archived_at END
        WHERE id = $1`,
      [id, patch.name ?? null, patch.note ?? null, patch.status ?? null],
    )
    if (!updated.rowCount) throw new ApiError('NOT_FOUND', 'There is no price channel with that id.')
    await auditIn(client, { staffId: principal.staffId, action: 'price_channel.updated', target: `price_channel:${id}`, metadata: patch })
    const one = await client.query<PriceChannelDto>('SELECT * FROM (' + SELECT_CHANNELS + ') t WHERE id = $1', [id])
    return one.rows[0]
  })
}

/**
 * Moving the shelf designation. Separate from PATCH because it re-prices every customer
 * with no channel at the counter the moment it lands — that deserves its own verb, its
 * own permission check at the route, and its own audit action.
 */
export async function makeChannelDefault(principal: Principal, id: string): Promise<PriceChannelDto> {
  return withTransaction(async (client) => {
    const target = await client.query<PriceChannelDto>('SELECT * FROM (' + SELECT_CHANNELS + ') t WHERE id = $1', [id])
    const channel = target.rows[0]
    if (!channel) throw new ApiError('NOT_FOUND', 'There is no price channel with that id.')
    if (channel.status !== 'active') throw new ApiError('CONFLICT', 'A retired list cannot become the shelf. Re-activate it first.')

    await client.query('UPDATE price_channels SET is_default = false WHERE is_default')
    await client.query('UPDATE price_channels SET is_default = true WHERE id = $1', [id])
    await auditIn(client, {
      staffId: principal.staffId,
      action: 'price_channel.default_moved',
      target: `price_channel:${id}`,
      metadata: { code: channel.code },
    })
    const after = await client.query<PriceChannelDto>('SELECT * FROM (' + SELECT_CHANNELS + ') t WHERE id = $1', [id])
    return after.rows[0]
  })
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

async function insertMaster<T extends QueryResultRow>(
  principal: Principal,
  sql: string,
  values: unknown[],
  projection: string,
  kind: string,
  audit: Record<string, unknown>,
): Promise<T> {
  return withTransaction(async (client) => {
    const inserted = await client.query<{ id: string }>(sql, values).catch((error) => {
      throw masterRefusal(error, kind)
    })
    await auditIn(client, {
      staffId: principal.staffId,
      action: `${kind}.created`,
      target: `${kind}:${inserted.rows[0].id}`,
      metadata: audit,
    })
    const one = await client.query<T>('SELECT * FROM (' + projection + ') t WHERE id = $1', [inserted.rows[0].id])
    return one.rows[0]
  })
}

async function deleteGuarded(
  principal: Principal,
  id: string,
  table: string,
  kind: string,
  usesSql: string,
  reason: string,
): Promise<{ id: string }> {
  const uses = await query<{ uses: string }>(usesSql, [id])
  if (Number(uses.rows[0].uses) > 0) {
    throw new ApiError('CONFLICT', `Cannot delete: ${reason}. Remove the references or rename this row instead.`)
  }
  return withTransaction(async (client) => {
    const removed = await client.query(`DELETE FROM ${table} WHERE id = $1`, [id])
    if (!removed.rowCount) throw new ApiError('NOT_FOUND', `There is no ${kind} with that id.`)
    await auditIn(client, { staffId: principal.staffId, action: `${kind}.deleted`, target: `${kind}:${id}` })
    return { id }
  })
}

/** Unique-violation wording per master. Everything else rethrows for the generic mapper. */
function masterRefusal(error: unknown, kind: string): unknown {
  const pg = error as { code?: string }
  if (pg.code === '23505') {
    return new ApiError('CONFLICT', `Another ${kind} already uses that value. Names on a shared master have to stay distinguishable.`)
  }
  if (pg.code === '23514' && kind === 'unit') {
    return new ApiError('CONFLICT', 'Only a base unit can carry a default fraction, and it must be 1.')
  }
  return error
}
