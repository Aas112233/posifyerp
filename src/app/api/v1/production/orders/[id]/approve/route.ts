import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { productionDecisionSchema } from '@/lib/server/contracts/production'
import { decideProductionOrder } from '@/lib/server/services/production'

// POST /api/v1/production/orders/:id/approve
//
// THE MOMENT STOCK MOVES. Materials go out at their gross quantity — net plus that material's own wastage,
// a figure the database computed and this endpoint only reads — and the finished good comes in. A shortage
// on any material refuses the whole run, naming the product and what is actually on the shelf.
//
// `inventory.approve`, not `inventory.adjust`: raising a run and posting it are two decisions, and the
// service locks the header row before reading its state so two approvers cannot both post one order.
// Replaying the same idempotency key returns the first answer; a second genuine press gets a 409 naming the
// state it is already in, because "approved" is a fact rather than a failure to retry.
export const POST = apiRoute(
  {
    body: productionDecisionSchema,
    permission: 'inventory.approve',
    idempotent: true,
    rate: { scope: 'production-write', limit: 60, windowMs: 60_000 },
  },
  async ({ params, principal }) => ({
    data: await decideProductionOrder(principal, z.string().uuid().parse(params.id), 'approve'),
  }),
)
