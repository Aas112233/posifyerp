import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { getPurchaseReturn } from '@/lib/server/services/purchase-returns'

// GET /api/v1/purchases/returns/:id
export const GET = apiRoute({ permission: 'purchasing.view' }, async ({ params, principal }) => {
  const id = z.string().uuid().safeParse(params.id)
  if (!id.success) throw new ApiError('VALIDATION_ERROR', 'That return id is not valid.')
  return { data: await getPurchaseReturn(principal, id.data) }
})
