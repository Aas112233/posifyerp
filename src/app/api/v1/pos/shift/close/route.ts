import { apiRoute } from '@/lib/server/http/route'
import { shiftCloseSchema } from '@/lib/server/contracts/pos'
import { closeShift } from '@/lib/server/services/shift'

// POST /api/v1/pos/shift/close — count the drawer and end the shift.
//
// Close-once is enforced by locking the row and refusing anything not 'open', so a replay
// cannot rewrite a counted figure after the money has left the counter. The response carries
// expected, counted and difference as strings: the till decides the words (short / over /
// balanced), the server only ever states the numbers.
export const POST = apiRoute(
  {
    body: shiftCloseSchema,
    permission: 'pos.access',
    idempotent: true,
    rate: { scope: 'shift-close', limit: 30, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({ data: await closeShift(principal, body) }),
)
