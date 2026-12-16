import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { leaveDecisionSchema, type LeaveDecisionInput } from '@/lib/server/contracts/hr'
import { decideLeave } from '@/lib/server/services/leave'

// POST /api/v1/hr/leave/:id/decision   { decision: 'approved' | 'declined', note? }
//
// A REQUEST IS DECIDED ONCE
//   The state, who decided it, when, and what they said are written together, and the
//   second decision is refused rather than applied. A decision that can be rewritten
//   without a trace is not a decision — it is somebody's memory of a conversation.
//   Changing the outcome means filing a new request, and both requests then stand in
//   the register.
//
// WHY THE REQUEST IS LOCKED, NOT MERELY READ
//   Two managers pressing the button at the same moment must produce one decision and
//   one refusal. The row is taken `FOR UPDATE` inside the transaction, so the second
//   decision reads the first one's state and is told the truth about it.
//
// THE NOTE IS OPTIONAL, THE ACTOR IS NOT
//   The person who decided is always recorded — that is the session, not the body. The
//   note is what the decider wants to say to the employee, and a refusal with no note
//   is a refusal the employee cannot ask about; but an empty note is allowed, because
//   not every approval needs a paragraph.
function readId(params: Record<string, string>): string {
  const result = z.string().uuid().safeParse(params.id)
  if (!result.success) throw new ApiError('VALIDATION_ERROR', 'That leave request id is not valid.')
  return result.data
}

export const POST = apiRoute(
  {
    body: leaveDecisionSchema,
    permission: 'staff.manage',
    idempotent: true,
    rate: { scope: 'hr-write', limit: 60, windowMs: 60_000 },
  },
  async ({ params, body, principal }) => ({
    data: await decideLeave(principal, readId(params), body as LeaveDecisionInput),
  }),
)
