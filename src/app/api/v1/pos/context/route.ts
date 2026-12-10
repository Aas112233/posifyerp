import { apiRoute } from '@/lib/server/http/route'
import { tillContextSchema, type TillContextQuery } from '@/lib/server/contracts/pos'
import { tillContext } from '@/lib/server/services/till'

// GET /api/v1/pos/context — which terminal is this, and which drawer is open on it.
//
// `pos.access` rather than `sales.create`: opening a till and looking at the drawer is not the
// same act as ringing a sale, and a manager who reviews the counter without selling anything
// still needs this screen to render. It is also the smallest permission that makes the answer
// safe to give, because the response carries the branch's terminal settings.
export const GET = apiRoute({ search: tillContextSchema, permission: 'pos.access' }, async ({ search, principal }) => ({
  data: await tillContext(principal, search as TillContextQuery),
}))
