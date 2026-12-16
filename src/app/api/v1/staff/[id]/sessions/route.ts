import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { pageQuerySchema } from '@/lib/server/http/envelope'
import { endAllSessions, listStaffSessions } from '@/lib/server/services/staff'

// GET    /api/v1/staff/:id/sessions   — where this person is signed in right now
// DELETE /api/v1/staff/:id/sessions   — end all of them
//
// LIVE SESSIONS ONLY, AND WHY THAT IS THE HONEST LIST
//   A revoked or expired row in `app_sessions` is waiting for the maintenance sweep, not waiting for
//   the manager. Showing them would ask the operator to work out from two timestamp columns which
//   device is still on, when the server can answer that in the WHERE clause. `npm run db:maintenance`
//   is what removes them.
//
// WHAT NEVER APPEARS
//   `token_hash`. It is the credential: a screen that listed it would have copied every live session
//   token into a browser, and anyone holding one of those is that person until the idle deadline. The
//   device string and the address are enough to point at a laptop, which is all this list is for.
//
// WHY THE DELETE EXISTS
//   `updateEmployee` refuses to move a signed-in person and says "end those sessions before moving
//   them". Until now that sentence had no button behind it, so the only way to obey it was a database
//   session. It is also the answer to a till left open at the end of a shift.
function readId(params: Record<string, string>): string {
  const result = z.string().uuid().safeParse(params.id)
  if (!result.success) throw new ApiError('VALIDATION_ERROR', 'That staff id is not valid.')
  return result.data
}

export const GET = apiRoute(
  { search: pageQuerySchema, permission: 'staff.view' },
  async ({ params, search, principal }) => {
    const page = await listStaffSessions(principal, readId(params), {
      limit: Number(search.limit),
      cursor: search.cursor ? String(search.cursor) : undefined,
    })
    return { data: page.rows, meta: { nextCursor: page.nextCursor, hasMore: page.hasMore } }
  },
)

export const DELETE = apiRoute(
  { permission: 'staff.manage', idempotent: true },
  async ({ params, principal }) => ({ data: await endAllSessions(principal, readId(params)) }),
)
