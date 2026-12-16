import { z } from 'zod'

/**
 * Locations. The table is `branches (id, name text NOT NULL, city text, is_default bool, created_at)`.
 * docs/inventory-warehouses.md — why a warehouse is a branch here, and why there is no delete.
 *
 * No unique index exists on `branches.name`, so this contract does not pretend otherwise: two locations may
 * share a name, and the screen prints the city beside every one so they can be told apart.
 */
const name = z.string().trim().min(2, 'A location needs a name.').max(80)
const city = z.string().trim().max(80).optional()

export const branchCreateSchema = z.object({ name, city })
export type BranchCreateInput = z.infer<typeof branchCreateSchema>

export const branchPatchSchema = z.object({ name, city })
  .partial()
  .refine((value) => Object.keys(value).length > 0, { message: 'Nothing to change — the request carried no field.' })
export type BranchPatchInput = z.infer<typeof branchPatchSchema>
