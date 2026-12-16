import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { getProductionOrder } from '@/lib/server/services/production'

// GET /api/v1/production/orders/:id
//
// Header plus lines plus this branch's on-hand per material. The on-hand figures are why the detail exists
// as its own read rather than as a field on the list: the approver decides from "can the shelf pay for this
// run?", and that number is only true at the moment they look.
export const GET = apiRoute({ permission: 'inventory.view' }, async ({ params, principal }) => ({
  data: await getProductionOrder(principal, z.string().uuid().parse(params.id)),
}))
