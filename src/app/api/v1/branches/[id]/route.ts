import { apiRoute } from '@/lib/server/http/route'
import { branchPatchSchema, type BranchPatchInput } from '@/lib/server/contracts/branches'
import { renameBranch } from '@/lib/server/services/branches'

// PATCH /api/v1/branches/:id   { name?, city? }
//
// Renaming a location is safe at any time: nothing joins to a branch by its name. There is no DELETE —
// stock levels, sales, transfers, counts and accounting periods all point here, so a closed shop is renamed
// and stopped being signed in to rather than removed from the record. docs/inventory-warehouses.md
export const PATCH = apiRoute(
  {
    body: branchPatchSchema,
    permission: 'settings.manage',
    rate: { scope: 'branch-write', limit: 30, windowMs: 60_000 },
  },
  async ({ params, body, principal }) => ({ data: await renameBranch(principal, params.id, body as BranchPatchInput) }),
)
