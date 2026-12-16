import { apiRoute } from '@/lib/server/http/route'
import { openingSchema, type OpeningInput } from '@/lib/server/contracts/counts'
import { setOpeningStock } from '@/lib/server/services/counts'

// POST /api/v1/inventory/opening   { productId, quantity, unitId? }
//
// The first stock a branch records for a product, and — unlike the old screen — a real
// ledger row: type `opening`, actor, reference. Where the branch already holds the
// product this refuses with CONFLICT, because after trading has started every quantity
// change is an adjustment with a reason and an approver. Idempotent so a network
// stutter cannot file the delivery twice.
export const POST = apiRoute(
  {
    body: openingSchema,
    permission: 'inventory.adjust',
    idempotent: true,
    rate: { scope: 'inventory-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({ status: 201, data: await setOpeningStock(principal, body as OpeningInput) }),
)
