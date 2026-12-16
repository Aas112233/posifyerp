import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { productionDecisionSchema, type ProductionDecisionInput } from '@/lib/server/contracts/production'
import { decideProductionOrder } from '@/lib/server/services/production'

// POST /api/v1/production/orders/:id/decline   { reason }
//
// Refusing a run. Nothing moves, and the order stays in the queue as a decision with a reason rather than
// disappearing: the raiser needs to learn that this recipe was refused and why. `inventory.approve` because
// it is the same judgement — this role decides whether the run happens — and a reason is required by the
// service, not merely invited.
export const POST = apiRoute(
  {
    body: productionDecisionSchema,
    permission: 'inventory.approve',
    idempotent: true,
    rate: { scope: 'production-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, params, principal }) => ({
    data: await decideProductionOrder(principal, z.string().uuid().parse(params.id), 'decline', (body as ProductionDecisionInput).reason),
  }),
)
