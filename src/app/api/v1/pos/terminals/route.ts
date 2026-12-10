import { apiRoute } from '@/lib/server/http/route'
import { terminalCreateSchema, type TerminalCreateInput } from '@/lib/server/contracts/terminals'
import { createTerminal, listTerminals } from '@/lib/server/services/terminals'

// GET /api/v1/pos/terminals — this branch's tills and every setting they carry.
//
// Inactive tills are included: the setup screen is where a till is retired and brought back, and a
// list that hides them leaves a shop unable to re-open one without a database edit.
export const GET = apiRoute({ permission: 'settings.view' }, async ({ principal }) => ({
  data: await listTerminals(principal),
}))

// POST /api/v1/pos/terminals
//
// A new till starts with the column defaults and a float of zero, because the float belongs to a
// shift, not to a terminal. `receipt_prefix` is the field that matters: it prefixes every receipt
// number, so it is unique per till and the database says so.
export const POST = apiRoute(
  {
    body: terminalCreateSchema,
    permission: 'settings.manage',
    idempotent: true,
    rate: { scope: 'terminal-create', limit: 20, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({ status: 201, data: await createTerminal(principal, body as TerminalCreateInput) }),
)
