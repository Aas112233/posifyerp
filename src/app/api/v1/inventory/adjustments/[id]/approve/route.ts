import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { adjustmentDecisionSchema } from '@/lib/server/contracts/inventory'
import { decideAdjustment } from '@/lib/server/services/adjustments'

// POST /api/v1/inventory/adjustments/:id/approve   { reason? }
//
// THE MOMENT STOCK MOVES
//   A pending adjustment is a proposal; this is the endpoint that posts it. That is
//   why the grant is `inventory.approve` and not `inventory.adjust`, and why the
//   service locks the header row before reading its state: two managers pressing
//   approve at the same second must not both post the same correction.
//
// Idempotent through the harness. A replay returns the first answer rather than
// re-posting, and a second genuine press gets a 409 naming the state it is already in
// — "approved" is a fact, not an error to retry.
export const POST = apiRoute(
  {
    body: adjustmentDecisionSchema,
    permission: 'inventory.approve',
    idempotent: true,
    rate: { scope: 'inventory-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, params, principal }) => {
    const id = z.string().uuid().parse(params.id)
    return { data: await decideAdjustment(principal, id, 'approve', body.reason) }
  },
)
