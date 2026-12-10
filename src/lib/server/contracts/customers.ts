import { z } from 'zod'

export const customerSearchSchema = z.object({
  /** Name or phone, partial. No code: the baseline's `customers` has no code column. */
  q: z.string().trim().min(1).max(60),
  limit: z.coerce.number().int().min(1).max(25).default(10),
})

export const customerCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(30).optional(),
  /** `customers.email` is a domain type, so the format rule is the database's, not this file's. */
  email: z.string().trim().max(254).optional(),
})

export type CustomerSearchQuery = z.infer<typeof customerSearchSchema>
export type CustomerCreateInput = z.infer<typeof customerCreateSchema>
