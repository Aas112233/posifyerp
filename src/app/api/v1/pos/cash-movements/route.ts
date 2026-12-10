import { apiRoute } from '@/lib/server/http/route'
import { cashMovementSchema, cashMovementSearchSchema, type CashMovementQuery } from '@/lib/server/contracts/pos'
import { listCashMovements, recordCashMovement } from '@/lib/server/services/shift'

// GET /api/v1/pos/cash-movements?registerId=&limit=&cursor= — the drawer's paper trail.
//
// Keyset on (created_at, id), newest first: a shift that ran for a year has thousands of these
// and the cashier only ever reads the tail.
export const GET = apiRoute({ search: cashMovementSearchSchema }, async ({ search, principal }) => {
  const page = await listCashMovements(principal, search as CashMovementQuery)
  return {
    data: page.rows,
    meta: { hasMore: page.hasMore, nextCursor: page.nextCursor, pageSize: page.rows.length },
  }
})

// POST /api/v1/pos/cash-movements — cash put in or taken out of an open drawer.
//
// A reason is mandatory: a drawer that changes without an explanation is the finding an audit
// writes up. The write is idempotent for the same reason as everything else that moves money on
// a retry, and an 'out' larger than the drawer holds is refused rather than allowed to make the
// shift unbalanceable.
export const POST = apiRoute(
  {
    body: cashMovementSchema,
    permission: 'pos.access',
    idempotent: true,
    rate: { scope: 'cash-move', limit: 60, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({ status: 201, data: await recordCashMovement(principal, body) }),
)
