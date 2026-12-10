import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { approvalPinSchema } from '@/lib/server/contracts/terminals'
import { setApprovalPin } from '@/lib/server/services/terminals'

const uuid = z.string().uuid()

// PUT /api/v1/pos/terminals/:id/approval-pin — the manager PIN for overrides at this till.
//
// PUT rather than PATCH because a PIN is not a field being edited: there is nothing to update
// against, and the previous value is deliberately unreadable. Sending the same PIN twice is
// therefore the same action, not a second one.
//
// It is its own sub-resource rather than a field on the settings PATCH for one reason: the
// settings response is a DTO that never carries the hash, and a client that could PATCH
// `approvalPinHash` directly could set a value the server never hashed. Separate endpoint,
// separate body, and the only writer of that column.
//
// The PIN itself never comes back: the response says whether one is set. Setting it is also what
// lets `requireApproval` be switched on, because the schema refuses an active till that requires
// approvals without a PIN to check.
export const PUT = apiRoute(
  {
    body: approvalPinSchema,
    permission: 'settings.manage',
    rate: { scope: 'approval-pin', limit: 10, windowMs: 60_000 },
  },
  async ({ body, params, principal }) => ({
    data: await setApprovalPin(principal, uuid.parse(params.id), (body as { pin: string }).pin),
  }),
)
