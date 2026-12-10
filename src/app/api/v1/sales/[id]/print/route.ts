import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { assertAnyPermission } from '@/lib/server/security/rbac'
import { printReceipt } from '@/lib/server/services/receipt'

const saleId = z.string().uuid()

// POST /api/v1/sales/:id/print — the payload for a receipt, and the reprint in the log.
//
// POST rather than GET because it records an event: who printed this receipt, when. A till that
// cannot say a receipt was printed twice has no answer when a customer claims two bags.
//
// The permission is deliberately wider than `sales.view` — a cashier holding only
// `sales.view_own` plus `pos.access` must be able to reprint the sale they just rang — so the
// check lives in the service, where it can compare the sale's own `staff_id`.
export const POST = apiRoute(
  {
    rate: { scope: 'receipt-print', limit: 120, windowMs: 60_000 },
  },
  async ({ params, principal }) => {
    await assertAnyPermission(principal, ['sales.view', 'sales.view_own', 'pos.access'])
    return { data: await printReceipt(principal, saleId.parse(params.id)) }
  },
)
