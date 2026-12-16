import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { getTransfer } from '@/lib/server/services/transfers'

// GET /api/v1/inventory/transfers/:id
//
// The document with its lines, including the unit snapshot each line stored, so a
// reprint shows the packaging of the day rather than today's.
//
// Visible to either end of the move: the sending branch and the receiving one. Any
// other branch answers exactly like an id that does not exist.
export const GET = apiRoute({ permission: 'inventory.view' }, async ({ params, principal }) => {
  const id = z.string().uuid().parse(params.id)
  return { data: await getTransfer(principal, id) }
})
