import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { assertAnyPermission } from '@/lib/server/security/rbac'
import { saleReturnSchema, type SaleReturnInput } from '@/lib/server/contracts/returns'
import { createSaleReturn, readReturnable } from '@/lib/server/services/returns'

const saleId = z.string().uuid()

// GET /api/v1/sales/:id/returns
//
// The receipt with what has already come back and what still can. A return screen that shows the
// sold quantity instead of the returnable one invites a second refund for the same item, and the
// server would refuse it — correctly, and annoyingly, at the moment the customer is standing there.
export const GET = apiRoute({ rate: { scope: 'returns-read', limit: 240, windowMs: 60_000 } }, async ({ params, principal }) => {
  await assertAnyPermission(principal, ['sales.view', 'pos.access'])
  return { data: await readReturnable(principal, saleId.parse(params.id)) }
})

// POST /api/v1/sales/:id/returns
//
// Guarded by `sales.void` rather than `sales.create`: handing back money a customer already paid is
// the same class of authority as reversing a receipt, and it is not the same authority as ringing
// one up. Idempotent because a return moves stock, cash and a gift card — retrying it without a key
// would refund twice.
//
// The refund is calculated by the server from the stored line. The request says which line and how
// many, and nothing about money.
export const POST = apiRoute(
  {
    body: saleReturnSchema,
    permission: 'sales.void',
    idempotent: true,
    rate: { scope: 'returns-write', limit: 40, windowMs: 60_000 },
  },
  async ({ body, params, principal }) => ({
    status: 201,
    data: await createSaleReturn(principal, saleId.parse(params.id), body as SaleReturnInput),
  }),
)
