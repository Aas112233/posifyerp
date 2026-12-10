import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { terminalUpdateSchema, type TerminalUpdateInput } from '@/lib/server/contracts/terminals'
import { updateTerminal } from '@/lib/server/services/terminals'

const uuid = z.string().uuid()

// PATCH /api/v1/pos/terminals/:id — change one or more settings.
//
// There is no DELETE: a till that has issued receipts is referenced by sales, registers and the
// counter log, and the honest way to stop using one is `isActive: false`. The database would
// refuse the delete anyway, and an endpoint that can only fail is a trap.
export const PATCH = apiRoute(
  {
    body: terminalUpdateSchema,
    permission: 'settings.manage',
    rate: { scope: 'terminal-update', limit: 60, windowMs: 60_000 },
  },
  async ({ body, params, principal }) =>
    ({ data: await updateTerminal(principal, uuid.parse(params.id), body as TerminalUpdateInput) }),
)

// The approval PIN is NOT a field here — see `approval-pin/route.ts` beside this file. A body that
// could set the hash through the settings PATCH would be a way to install a PIN the server never
// hashed, so this endpoint only accepts the settings the DTO also returns.
