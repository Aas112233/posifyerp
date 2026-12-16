import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { purchaseOrderCancelSchema, type PurchaseOrderCancelInput } from '@/lib/server/contracts/purchases'
import { cancelPurchaseOrder } from '@/lib/server/services/purchase-orders'

// POST /api/v1/purchases/orders/:id/cancel   { reason }
//
// Void is not delete. The order keeps its row and its number and gains who reversed it and why —
// `purchase_orders_cancellation_is_attributed` refuses the state where a cancellation has no name
// attached. A supplier may already have picked the order against that number.
export const POST = apiRoute(
  { body: purchaseOrderCancelSchema, permission: 'purchasing.manage' },
  async ({ params, body, principal }) => {
    const id = z.string().uuid().safeParse(params.id)
    if (!id.success) throw new ApiError('VALIDATION_ERROR', 'That order id is not valid.')
    return { data: await cancelPurchaseOrder(principal, id.data, (body as PurchaseOrderCancelInput).reason) }
  },
)
