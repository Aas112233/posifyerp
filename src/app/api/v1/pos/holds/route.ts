import { apiRoute } from '@/lib/server/http/route'
import { holdCreateSchema, holdListSchema, type HoldListQuery } from '@/lib/server/contracts/holds'
import { createHold, listHolds } from '@/lib/server/services/holds'

// POST /api/v1/pos/holds — park a cart on a till.
//
// Idempotent so a retry returns the cart it already made rather than parking a second one under
// the next slip number.
export const POST = apiRoute(
  {
    body: holdCreateSchema,
    permission: 'pos.access',
    idempotent: true,
    rate: { scope: 'pos-hold', limit: 120, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({ status: 201, data: await createHold(principal, body) }),
)

// GET /api/v1/pos/holds?terminalId= — what is parked on this till, newest first.
export const GET = apiRoute({ search: holdListSchema, permission: 'pos.access' }, async ({ search, principal }) => ({
  data: await listHolds(principal, search as HoldListQuery),
}))
