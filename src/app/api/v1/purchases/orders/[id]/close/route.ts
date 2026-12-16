import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { purchaseOrderCloseSchema } from '@/lib/server/contracts/purchases'
import { closePurchaseOrder } from '@/lib/server/services/purchase-orders'

// POST /api/v1/purchases/orders/:id/close   { reason }
//
// "The rest is not coming." Distinct from a cancellation: the order was delivered short and accepted,
// and the reorder screen should stop asking about the remainder. Nothing about the stock or the
// payable changes here — both were decided by the invoice that actually arrived.
export const POST = apiRoute(
  { body: purchaseOrderCloseSchema, permission: 'purchasing.manage' },
  async ({ params, body, principal }) => {
    const id = z.string().uuid().safeParse(params.id)
    if (!id.success) throw new ApiError('VALIDATION_ERROR', 'That order id is not valid.')
    const reason = (body as { reason: string }).reason
    return { data: await closePurchaseOrder(principal, id.data, reason) }
  },
)
