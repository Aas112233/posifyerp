import { apiRoute } from '@/lib/server/http/route'
import {
  adjustmentCreateSchema,
  adjustmentSearchSchema,
  type AdjustmentCreateInput,
  type AdjustmentSearchQuery,
} from '@/lib/server/contracts/inventory'
import { createAdjustment, listAdjustments } from '@/lib/server/services/adjustments'

// GET  /api/v1/inventory/adjustments?state=&limit=&cursor=
// POST /api/v1/inventory/adjustments   { adjustedOn?, reason, backdateReason?, lines[] }
//
// READING AND RAISING ARE DIFFERENT GRANTS
//   `inventory.view` reads the list; `inventory.adjust` raises a document. A cashier
//   who may look up "did anyone correct this?" is not automatically someone who may
//   correct it, and the two names already exist in the permission catalogue.
//
// WHAT THE BODY MAY NOT SAY
//   No branch, no staff id, no reference, no state. The branch and the actor come from
//   the session, the reference from the database's own counter, and the state from
//   whether the caller holds `inventory.approve`. A client that could send
//   `state: 'approved'` would be approving its own correction.
export const GET = apiRoute(
  { search: adjustmentSearchSchema, permission: 'inventory.view' },
  async ({ search, principal }) => {
    const page = await listAdjustments(principal, search as AdjustmentSearchQuery)
    return { data: page.rows, meta: { nextCursor: page.nextCursor, hasMore: page.hasMore } }
  },
)

export const POST = apiRoute(
  {
    body: adjustmentCreateSchema,
    permission: 'inventory.adjust',
    // A retried save must not write a second correction: the stock would move twice
    // and the paper would show two documents for one decision.
    idempotent: true,
    rate: { scope: 'inventory-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({
    status: 201,
    data: await createAdjustment(principal, body as AdjustmentCreateInput),
  }),
)
