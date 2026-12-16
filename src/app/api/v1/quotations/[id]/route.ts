import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { getQuotation } from '@/lib/server/services/quotations'

const quoteId = z.string().uuid()

// GET /api/v1/quotations/:id — header plus the priced lines, for the review screen and the
// convert flow's confirmation step. Writes are sub-path actions (`/decline`, `/convert`),
// matching how void, approve and receive read across this API.
export const GET = apiRoute({ permission: 'sales.view' }, async ({ params, principal }) => ({
  data: await getQuotation(principal, quoteId.parse(params.id)),
}))
