import { z } from 'zod'

/**
 * The small masters the catalog joins to: units, categories, brands, VAT types and price
 * channels. Reads need no contract beyond ids; these govern what a form may file.
 *
 * None of these tables carries money that a customer can be charged from — a unit is a
 * word, a category is a shelf label — so the schemas are short on purpose. What they do
 * enforce is the vocabulary rules the whole app depends on: one VAT master (every picker
 * reads vat_types, nobody types a percentage), one default price channel, unit names that
 * printers and imported sheets can actually key against.
 */

const uuid = z.string().uuid()

const name = z.string().trim().min(1).max(120)

export const unitCreateSchema = z.object({
  name,
  /** The code the old mock called `unit_code` and printed documents key on: Piece, CTN. */
  abbreviation: z.string().trim().min(1).max(12),
  isBase: z.boolean().default(false),
  /** Only a base unit may pin a default fraction, and then it is 1 — `units_check` says so. */
  defaultFraction: z
    .string()
    .trim()
    .regex(/^\d{1,12}(\.\d{1,3})?$/, 'Send the fraction as a decimal string.')
    .optional(),
})
export type UnitCreateInput = z.infer<typeof unitCreateSchema>

export const unitPatchSchema = unitCreateSchema.partial().refine(
  (v) => Object.values(v).some((x) => x !== undefined),
  'Send at least one field to change.',
)
export type UnitPatchInput = z.infer<typeof unitPatchSchema>

export const categoryCreateSchema = z.object({
  name,
  parentId: uuid.nullish(),
})
export type CategoryCreateInput = z.infer<typeof categoryCreateSchema>

export const categoryPatchSchema = z
  .object({ name: name.optional(), parentId: uuid.nullish() })
  .refine((v) => v.name !== undefined || v.parentId !== undefined, 'Send at least one field to change.')
export type CategoryPatchInput = z.infer<typeof categoryPatchSchema>

export const brandCreateSchema = z.object({ name })
export type BrandCreateInput = z.infer<typeof brandCreateSchema>

export const brandPatchSchema = z.object({ name }).refine((v) => v.name !== undefined, 'Send the new name.')
export type BrandPatchInput = z.infer<typeof brandPatchSchema>

export const vatTypeCreateSchema = z.object({
  name,
  /** Percentage as filed on the master: "15" or "15.00" — the column is numeric(5,2). */
  rate: z.string().trim().regex(/^\d{1,3}(\.\d{1,2})?$/, 'The rate is a percentage, 0 to 100.').refine((v) => Number(v) <= 100, 'The rate is a percentage, 0 to 100.'),
  kind: z.enum(['sale', 'purchase', 'both']),
  note: z.string().trim().max(500).optional(),
})
export type VatTypeCreateInput = z.infer<typeof vatTypeCreateSchema>

export const vatTypePatchSchema = vatTypeCreateSchema.partial().refine(
  (v) => Object.values(v).some((x) => x !== undefined),
  'Send at least one field to change.',
)
export type VatTypePatchInput = z.infer<typeof vatTypePatchSchema>

export const priceChannelCreateSchema = z.object({
  /** The stable key products and customers name (`WHOLESALE`). Changing it is a new list. */
  code: z.string().trim().regex(/^[A-Z0-9][A-Z0-9_-]{1,23}$/, 'Use 2 to 24 characters: A–Z, 0–9, underscore, dash.'),
  name,
  note: z.string().trim().max(500).optional(),
  isDefault: z.boolean().default(false),
})
export type PriceChannelCreateInput = z.infer<typeof priceChannelCreateSchema>

/**
 * Code and default-ness are not PATCHable here: renaming the key every product row and
 * every past sale references would rewrite history rather than a label. Moving the shelf
 * designation is its own explicit command because it silently re-prices every unassigned
 * customer at the counter.
 */
export const priceChannelPatchSchema = z
  .object({
    name: name.optional(),
    note: z.string().trim().max(500).optional(),
    status: z.enum(['active', 'archived']).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Send at least one field to change.')
export type PriceChannelPatchInput = z.infer<typeof priceChannelPatchSchema>

export const priceChannelDefaultSchema = z.object({ isDefault: z.literal(true) })
