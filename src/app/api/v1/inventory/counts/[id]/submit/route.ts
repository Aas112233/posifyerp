import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { submitCount } from '@/lib/server/services/counts'

// POST /api/v1/inventory/counts/:id/submit
//
// Hands the sheet to the approver. Deliberately not folded into approve: the point of
// `count_state` is that the person who counted and the person who signs are roles, and
// a screen that can only do both at once cannot show the sheet waiting for a signature.
export const POST = apiRoute(
  { permission: 'inventory.adjust', rate: { scope: 'inventory-write', limit: 60, windowMs: 60_000 } },
  async ({ params, principal }) => {
    const id = z.string().uuid().parse(params.id)
    return { data: await submitCount(principal, id) }
  },
)
