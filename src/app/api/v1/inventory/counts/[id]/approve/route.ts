import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { approveCount } from '@/lib/server/services/counts'

// POST /api/v1/inventory/counts/:id/approve
//
// THE MOMENT THE SHELF CHANGES. Every non-zero variance on the sheet posts as a `count`
// movement under the sheet's own reference, inside one transaction — an approval that
// applied half a sheet would reconcile to neither count. `inventory.approve`, guarded on
// the row, so two managers clicking at once post the variance exactly once.
export const POST = apiRoute(
  { permission: 'inventory.approve', idempotent: true, rate: { scope: 'inventory-write', limit: 60, windowMs: 60_000 } },
  async ({ params, principal }) => {
    const id = z.string().uuid().parse(params.id)
    return { data: await approveCount(principal, id) }
  },
)
