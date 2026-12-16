import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { getPurchaseInvoice } from '@/lib/server/services/purchase-invoices'

// GET /api/v1/purchases/invoices/:id
//
// Header, line detail and the payable the invoice created, in one read: the screen that shows the
// paper has to show what is still owed on it, and making that a second round trip invites the two
// halves to be rendered from different moments.
export const GET = apiRoute({ permission: 'purchasing.view' }, async ({ params, principal }) => {
  const id = z.string().uuid().safeParse(params.id)
  if (!id.success) throw new ApiError('VALIDATION_ERROR', 'That invoice id is not valid.')
  return { data: await getPurchaseInvoice(principal, id.data) }
})
