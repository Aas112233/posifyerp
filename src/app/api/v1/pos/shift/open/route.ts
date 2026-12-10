import { apiRoute } from '@/lib/server/http/route'
import { shiftOpenSchema } from '@/lib/server/contracts/pos'
import { openShift } from '@/lib/server/services/shift'

// POST /api/v1/pos/shift/open — start a drawer on a till.
//
// Idempotent because the cashier who does not see the response taps again, and a second open
// register on the same terminal is a shift that can never be reconciled. The unique index
// `registers_one_open_per_terminal` is the real guard; the replay means the retry gets the
// register it was waiting for instead of a 409 it cannot use.
export const POST = apiRoute(
  {
    body: shiftOpenSchema,
    permission: 'pos.access',
    idempotent: true,
    rate: { scope: 'shift-open', limit: 30, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({ status: 201, data: await openShift(principal, body) }),
)
