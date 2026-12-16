import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { billPaymentSearchSchema, supplierPaymentCreateSchema, type SupplierPaymentCreateInput } from '@/lib/server/contracts/purchases'
import { listBillPayments, recordBillPayment } from '@/lib/server/services/supplier-payables'
import { requireIdempotencyKey } from '@/lib/server/services/purchase-documents'

// GET  /api/v1/purchases/bills/:id/payments?limit=&cursor=
// POST /api/v1/purchases/bills/:id/payments   { amount, method, paidOn?, reference?, backdateReason? }
//
// `purchasing.pay`, which is the grant that moves money out of the shop. It is separate from
// `purchasing.receive` because creating a payable and discharging it are different responsibilities,
// and a shop should be able to give a receiving clerk the first without the second.
//
// WHY THIS IS IDEMPOTENT LIKE THE SALE
//   A payment whose response was lost is the one retry in this module that duplicates money rather
//   than paper. The claim stops the simultaneous double-press; the key stamped on the row stops the
//   retry that arrives after the claim has expired.
export const GET = apiRoute({ search: billPaymentSearchSchema, permission: 'purchasing.view' }, async ({ params, search, principal }) => {
  const id = z.string().uuid().safeParse(params.id)
  if (!id.success) throw new ApiError('VALIDATION_ERROR', 'That bill id is not valid.')
  const page = await listBillPayments(principal, id.data, search as { limit: number; cursor?: string })
  return { data: page.rows, meta: { hasMore: page.hasMore, nextCursor: page.nextCursor } }
})

export const POST = apiRoute(
  {
    body: supplierPaymentCreateSchema,
    permission: 'purchasing.pay',
    idempotent: true,
    rate: { scope: 'purchasing-write', limit: 60, windowMs: 60_000 },
  },
  async ({ request, params, body, principal }) => {
    const id = z.string().uuid().safeParse(params.id)
    if (!id.success) throw new ApiError('VALIDATION_ERROR', 'That bill id is not valid.')
    return {
      status: 201,
      data: await recordBillPayment(principal, id.data, body as SupplierPaymentCreateInput, requireIdempotencyKey(request)),
    }
  },
)
