import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { approveTransferRequest } from '@/lib/server/services/transfers'

// POST /api/v1/inventory/transfers/:id/approve
//
// The request was raised at the origin; only the ORIGIN may approve, because this is the
// call that removes stock from a shelf it holds. Both legs post in one transaction under
// the reference the request already carried, and the `requested`-guarded update makes a
// double-click a CONFLICT rather than a doubled shipment.
export const POST = apiRoute(
  { permission: 'inventory.approve', idempotent: true, rate: { scope: 'inventory-write', limit: 60, windowMs: 60_000 } },
  async ({ params, principal }) => {
    const id = z.string().uuid().parse(params.id)
    return { data: await approveTransferRequest(principal, id) }
  },
)
