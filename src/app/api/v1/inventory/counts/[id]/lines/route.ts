import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { countLineSchema, type CountLineInput } from '@/lib/server/contracts/counts'
import { recordCountLine } from '@/lib/server/services/counts'

// POST /api/v1/inventory/counts/:id/lines   { productId, counted, unitId? }
//
// One product, one line, as many times as the counter needs — the sheet is open until
// it is handed in, and a last-write-wins record of the same product needs no
// idempotency key (recording 12 again is still 12). `variance` is never an input: it is
// what the difference between the sheet and the count IS, and the database says so.
export const POST = apiRoute(
  {
    body: countLineSchema,
    permission: 'inventory.adjust',
    rate: { scope: 'inventory-write', limit: 240, windowMs: 60_000 },
  },
  async ({ body, params, principal }) => {
    const id = z.string().uuid().parse(params.id)
    return { status: 201, data: await recordCountLine(principal, id, body as CountLineInput) }
  },
)
