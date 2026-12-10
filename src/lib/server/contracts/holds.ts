import { z } from 'zod'

// Parked carts. The table is from the baseline (`pos_holds`): lines are "priced at hold time,
// reloaded as-is", and `expires_at` is how a till stops showing a cart nobody came back for.

const uuid = z.string().uuid()

/**
 * A line as the till displayed it. `unitPrice` and `lineTotal` are display-only: a sale created
 * from this cart sends no prices at all and is priced by `POST /api/v1/sales`, so a hold cannot
 * become a way to sell at a price the shop never set.
 */
export const holdLineSchema = z.object({
  productId: uuid,
  name: z.string().trim().min(1).max(200),
  sku: z.string().trim().max(60).optional(),
  quantity: z.coerce.number().gt(0).lt(1_000_000),
  unitId: uuid.nullish(),
  unitName: z.string().trim().max(40).optional(),
  unitPrice: z.coerce.number().gte(0).lte(99_999_999),
  discount: z.coerce.number().gte(0).lte(99_999).default(0),
  lineTotal: z.coerce.number().gte(0).lte(99_999_999),
})

export const holdCreateSchema = z.object({
  terminalId: uuid,
  customerId: uuid.optional(),
  lines: z.array(holdLineSchema).min(1).max(200),
})

export const holdListSchema = z.object({
  terminalId: uuid,
  limit: z.coerce.number().int().min(1).max(100).default(50),
})

export type HoldLineInput = z.infer<typeof holdLineSchema>
export type HoldCreateInput = z.infer<typeof holdCreateSchema>
export type HoldListQuery = z.infer<typeof holdListSchema>
