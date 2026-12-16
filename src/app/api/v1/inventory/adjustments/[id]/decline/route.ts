import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { adjustmentDecisionSchema } from '@/lib/server/contracts/inventory'
import { decideAdjustment } from '@/lib/server/services/adjustments'

// POST /api/v1/inventory/adjustments/:id/decline   { reason? }
//
// A DECLINE IS KEPT, NOT DELETED
//   The row stays with its number and gains who answered it and why. Deleting a
//   proposal would erase the fact that somebody asked for a correction and was
//   refused — which is the one thing an auditor wants to see when the same
//   correction is asked for again next week by the same person.
export const POST = apiRoute(
  {
    body: adjustmentDecisionSchema,
    permission: 'inventory.approve',
    idempotent: true,
    rate: { scope: 'inventory-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, params, principal }) => {
    const id = z.string().uuid().parse(params.id)
    return { data: await decideAdjustment(principal, id, 'decline', body.reason) }
  },
)
