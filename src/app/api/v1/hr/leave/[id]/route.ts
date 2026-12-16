import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { getLeave } from '@/lib/server/services/leave'

// GET /api/v1/hr/leave/:id
//
// The DECISION is a separate endpoint (`POST .../:id/decision`) rather than a PATCH on
// the request. A decision is an event with an actor, a time and a reason; it is not
// another field on a row, and giving it its own endpoint keeps the "decided once"
// rule in one place instead of hardening it into the shape of the API.
function readId(params: Record<string, string>): string {
  const result = z.string().uuid().safeParse(params.id)
  if (!result.success) throw new ApiError('VALIDATION_ERROR', 'That leave request id is not valid.')
  return result.data
}

export const GET = apiRoute({ permission: 'staff.view' }, async ({ params, principal }) => ({
  data: await getLeave(principal, readId(params)),
}))
