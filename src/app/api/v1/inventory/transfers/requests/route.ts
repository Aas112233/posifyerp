import { apiRoute } from '@/lib/server/http/route'
import { transferRequestSchema, type TransferRequestInput } from '@/lib/server/contracts/counts'
import { createTransferRequest } from '@/lib/server/services/transfers'

// POST /api/v1/inventory/transfers/requests   { toBranchId, plannedFor?, notes?, lines[] }
//
// Raises a transfer WITHOUT touching the shelf. The origin is the caller's session
// branch and the stock is not checked here — a request is what a shop files the evening
// before the truck runs, when tonight's number is not tomorrow's problem. Checking and
// moving both happen at approval, by the origin, under this document's reference.
export const POST = apiRoute(
  {
    body: transferRequestSchema,
    permission: 'inventory.adjust',
    idempotent: true,
    rate: { scope: 'inventory-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({ status: 201, data: await createTransferRequest(principal, body as TransferRequestInput) }),
)
