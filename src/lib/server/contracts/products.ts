import { z } from 'zod'
import { pageQuerySchema } from '../http/envelope'

/**
 * The catalog contracts: what a caller may ask for and what it may file.
 *
 * Prices arrive as decimal STRINGS (`0010` gave the columns numeric(14,2)); a JS number
 * crossing this boundary is how a product gets filed at 19.990000000000002 and the shelf
 * disagrees with the till. Quantities (fractions, thresholds, reorder points) are
 * numeric(14,3) — counts of things, typed on the form, same string discipline.
 *
 * The nested arrays (`units`, `channelPrices`, `thresholds`) replace wholesale on PATCH,
 * which is what the product form actually submits — it renders every row it knows and
 * the operator edits that grid. A per-row mutation API would be two vocabularies for one
 * grid, and the form would have to diff them correctly to avoid losing a row.
 */

const uuid = z.string().uuid()

/** Money as the shop files it: non-negative, two decimals, no exponent. */
const money = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Send the amount as a decimal string, for example "250.00".')

/** A count with up to three decimals, matching numeric(14,3). */
const qty = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,3})?$/, 'Send the quantity as a decimal string, for example "24".')

export const productQuerySchema = pageQuerySchema.extend({
  /** Matches sku or name (both partial) and barcode (exact) — the till and the list search this way. */
  q: z.string().trim().min(1).max(80).optional(),
  categoryId: uuid.optional(),
  brandId: uuid.optional(),
  status: z.enum(['active', 'archived', 'all']).default('all'),
  /** Picker filters: the product form's flags are exactly what purchase and recipe pickers need. */
  saleable: z
    .string()
    .optional()
    .transform((v) => (v === 'true' ? true : v === 'false' ? false : undefined)),
  purchasable: z
    .string()
    .optional()
    .transform((v) => (v === 'true' ? true : v === 'false' ? false : undefined)),
  rawMaterial: z
    .string()
    .optional()
    .transform((v) => (v === 'true' ? true : v === 'false' ? false : undefined)),
})

export type ProductQuery = z.infer<typeof productQuerySchema>

const productUnitSchema = z.object({
  unitId: uuid,
  /** How many base units one of this pack holds. numeric(14,3), must be > 0 (the column says so). */
  fraction: qty.refine((v) => Number(v) > 0, 'A pack must hold more than zero base units.'),
  barcode: z.string().trim().max(64).optional(),
  altBarcodes: z.array(z.string().trim().max(64)).max(20).default([]),
  costPrice: money.optional(),
})

const channelPriceSchema = z.object({
  channelCode: z.string().trim().regex(/^[A-Z0-9][A-Z0-9_-]{1,23}$/, 'Channel codes are uppercase, e.g. "WHOLESALE".'),
  unitId: uuid,
  price: money,
  discount: z
    .string()
    .trim()
    .regex(/^\d{1,3}(\.\d{1,2})?$/, 'The discount is a percentage, 0 to 100.')
    .refine((v) => Number(v) <= 100, 'The discount is a percentage, 0 to 100.')
    .default('0'),
})

const thresholdSchema = z.object({
  unitId: uuid,
  min: qty.default('0'),
  max: qty.optional(),
  reorderAlert: qty.optional(),
})

const flags = {
  saleable: z.boolean().optional(),
  purchasable: z.boolean().optional(),
  rawMaterial: z.boolean().optional(),
}

const identity = {
  sku: z.string().trim().min(1).max(64),
  barcode: z.string().trim().max(64).optional(),
  name: z.string().trim().min(1).max(200),
  nameAlt: z.string().trim().max(200).optional(),
  description: z.string().trim().max(4000).optional(),
  categoryId: uuid.nullish(),
  brandId: uuid.nullish(),
  /** The base unit. Immutable once stock exists for this product — the service enforces that. */
  unitId: uuid.nullish(),
}

const economics = {
  price: money,
  cost: money,
  /** BASE units — the comparison runs against on_hand, so it shares its unit (AGENTS.md, Units). */
  reorderPoint: qty.default('0'),
  saleVatId: uuid.nullish(),
  purchaseVatId: uuid.nullish(),
  loyaltyMode: z.enum(['default', 'fixed', 'none']).default('default'),
  loyaltyPoints: money.default('0'),
}

export const productCreateSchema = z
  .object({
    ...identity,
    ...economics,
    status: z.enum(['active', 'archived']).default('active'),
    ...flags,
    units: z.array(productUnitSchema).max(20).default([]),
    channelPrices: z.array(channelPriceSchema).max(60).default([]),
    thresholds: z.array(thresholdSchema).max(20).default([]),
  })
  .refine((v) => v.loyaltyMode !== 'fixed' || Number(v.loyaltyPoints) > 0, {
    path: ['loyaltyPoints'],
    message: 'A fixed loyalty override needs points per unit above zero — otherwise it is the same as "none".',
  })

export type ProductCreateInput = z.infer<typeof productCreateSchema>

/**
 * Every field is optional; an empty patch is refused by the service, because a form that
 * "saved" nothing is the bug this endpoint would otherwise be blamed for (same rule the
 * terminal PATCH applies). `.partial()` also strips the create defaults — a patch that
 * quietly filed `loyaltyMode: "default"` because the caller omitted it would be writing
 * over a value the operator never touched.
 */
export const productPatchSchema = z
  .object({
    ...identity,
    ...economics,
    status: z.enum(['active', 'archived']),
    ...flags,
    units: z.array(productUnitSchema).max(20),
    channelPrices: z.array(channelPriceSchema).max(60),
    thresholds: z.array(thresholdSchema).max(20),
  })
  .partial()
  .refine(
    (v) =>
      v.loyaltyMode === undefined ||
      v.loyaltyMode === 'default' ||
      v.loyaltyMode === 'none' ||
      Number(v.loyaltyPoints ?? '0') > 0,
    { path: ['loyaltyPoints'], message: 'A fixed loyalty override needs points per unit above zero.' },
  )

export type ProductPatchInput = z.infer<typeof productPatchSchema>
