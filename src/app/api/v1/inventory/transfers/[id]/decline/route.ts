import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { transferDecisionSchema, type TransferDecisionInput } from '@/lib/server/contracts/counts'
import { declineTransferRequest } from '@/lib/server/services/transfers'

// POST /api/v1/inventory/transfers/:id/decline   { reason }
//
// Either side of a request may refuse it — the origin cannot ship, the destination no
// longer needs it — and the reason is required: a request that dies with no sentence
// attached is a form both shops still have to chase.
export const POST = apiRoute(
  {
    body: transferDecisionSchema,
    permission: 'inventory.approve',
    rate: { scope: 'inventory-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, params, principal }) => {
    const id = z.string().uuid().parse(params.id)
    return { data: await declineTransferRequest(principal, id, (body as TransferDecisionInput).reason) }
  },
)
