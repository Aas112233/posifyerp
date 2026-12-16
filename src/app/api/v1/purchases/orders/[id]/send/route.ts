import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { purchaseOrderSendSchema } from '@/lib/server/contracts/purchases'
import { sendPurchaseOrder } from '@/lib/server/services/purchase-orders'

// POST /api/v1/purchases/orders/:id/send   {}
//
// draft → sent, and the point where the document stops being editable. Sending is a separate action
// rather than a field on the PATCH because it is a different decision: the first is "this is what we
// want", the second is "a supplier is now acting on it". `purchasing.manage` covers both, and the
// state guard lives in the UPDATE's WHERE clause so two people cannot both be the one who sent it.
export const POST = apiRoute({ body: purchaseOrderSendSchema, permission: 'purchasing.manage' }, async ({ params, principal }) => {
  const id = z.string().uuid().safeParse(params.id)
  if (!id.success) throw new ApiError('VALIDATION_ERROR', 'That order id is not valid.')
  return { data: await sendPurchaseOrder(principal, id.data) }
})
