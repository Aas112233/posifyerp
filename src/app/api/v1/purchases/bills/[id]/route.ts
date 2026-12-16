import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { getSupplierBill } from '@/lib/server/services/supplier-payables'

// GET /api/v1/purchases/bills/:id
export const GET = apiRoute({ permission: 'purchasing.view' }, async ({ params }) => {
  const id = z.string().uuid().safeParse(params.id)
  if (!id.success) throw new ApiError('VALIDATION_ERROR', 'That bill id is not valid.')
  return { data: await getSupplierBill(id.data) }
})
