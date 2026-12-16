import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { purchaseOrderPatchSchema, type PurchaseOrderPatchInput } from '@/lib/server/contracts/purchases'
import { getPurchaseOrder, updatePurchaseOrder } from '@/lib/server/services/purchase-orders'

// GET   /api/v1/purchases/orders/:id
// PATCH /api/v1/purchases/orders/:id   — drafts only; `lines`, when present, replaces the line set
function readId(params: Record<string, string>): string {
  const result = z.string().uuid().safeParse(params.id)
  if (!result.success) throw new ApiError('VALIDATION_ERROR', 'That order id is not valid.')
  return result.data
}

export const GET = apiRoute({ permission: 'purchasing.view' }, async ({ params, principal }) => ({
  data: await getPurchaseOrder(principal, readId(params)),
}))

export const PATCH = apiRoute(
  { body: purchaseOrderPatchSchema, permission: 'purchasing.manage' },
  async ({ params, body, principal }) => ({
    data: await updatePurchaseOrder(principal, readId(params), body as PurchaseOrderPatchInput),
  }),
)
