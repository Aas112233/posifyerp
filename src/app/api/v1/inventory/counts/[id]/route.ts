import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { getCount } from '@/lib/server/services/counts'

// GET /api/v1/inventory/counts/:id — the sheet with every line, expected against the
// latest count typed for it. Branch-scoped: a sheet belongs to one shelf, not the chain.
export const GET = apiRoute({ permission: 'inventory.view' }, async ({ params, principal }) => {
  const id = z.string().uuid().parse(params.id)
  return { data: await getCount(principal, id) }
})
