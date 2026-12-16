import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { getAdjustment } from '@/lib/server/services/adjustments'

// GET /api/v1/inventory/adjustments/:id
//
// The document with its lines, which is what an approver has to read before saying
// yes. Approving from a list row alone would be approving a reference number.
//
// Scoped to the caller's branch in the service's WHERE clause: an id from another
// branch answers exactly like an id that does not exist, so this cannot be used to
// learn which adjustment ids are real.
export const GET = apiRoute({ permission: 'inventory.view' }, async ({ params, principal }) => {
  const id = z.string().uuid().parse(params.id)
  return { data: await getAdjustment(principal, id) }
})
