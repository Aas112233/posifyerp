import { apiRoute } from '@/lib/server/http/route'
import {
  leaveCreateSchema,
  leaveSearchSchema,
  type LeaveCreateInput,
  type LeaveSearchQuery,
} from '@/lib/server/contracts/hr'
import { createLeave, listLeave } from '@/lib/server/services/leave'

// GET  /api/v1/hr/leave?q=&state=&staffId=&from=&to=&limit=&cursor=
// POST /api/v1/hr/leave   { staffId, kind, startsOn, endsOn, reason? }
//
// WHY `days` IS NOT IN THE BODY
//   The number of days is derived from the two dates, server-side, inside the
//   transaction that writes the row. A client that sent its own arithmetic would be a
//   client that could put eleven days on a fortnight, and the paper and the row would
//   disagree. What is counted is inclusive CALENDAR days: the shop's working week and
//   its holidays are not in this schema, so claiming to count working days would be
//   claiming to know something nobody has told us.
//
// WHY FILING A REQUEST IS A `staff.manage` ACTION
//   There is no "my leave" screen and no self-service endpoint here: the register is
//   how a request enters the system, so it takes the grant that covers changing the
//   staff record. The employee themselves is named by `staffId`, and the service
//   refuses anybody outside the caller's branch.
export const GET = apiRoute(
  { search: leaveSearchSchema, permission: 'staff.view' },
  async ({ search, principal }) => {
    const page = await listLeave(principal, search as LeaveSearchQuery)
    return { data: page.rows, meta: { hasMore: page.hasMore, nextCursor: page.nextCursor } }
  },
)

export const POST = apiRoute(
  {
    body: leaveCreateSchema,
    permission: 'staff.manage',
    idempotent: true,
    rate: { scope: 'hr-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({
    status: 201,
    data: await createLeave(principal, body as LeaveCreateInput),
  }),
)
