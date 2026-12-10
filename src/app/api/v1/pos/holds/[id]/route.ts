import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { discardHold, resumeHold } from '@/lib/server/services/holds'

const holdId = z.string().uuid()

// GET /api/v1/pos/holds/:id — resume a cart. The read is logged as a `resume`, which is why this
// is a POST-shaped read on purpose: it is the moment the counter takes responsibility for it.
export const GET = apiRoute({ permission: 'pos.access' }, async ({ params, principal }) => ({
  data: await resumeHold(principal, holdId.parse(params.id)),
}))

// DELETE /api/v1/pos/holds/:id — throw the cart away. No audit row: nothing was ever sold, and
// the counter's log is the record of money and overrides, not of every keystroke.
export const DELETE = apiRoute({ permission: 'pos.access' }, async ({ params, principal }) => ({
  data: await discardHold(principal, holdId.parse(params.id)),
}))
