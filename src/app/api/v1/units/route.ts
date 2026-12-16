import { apiRoute } from '@/lib/server/http/route'
import { unitCreateSchema, type UnitCreateInput } from '@/lib/server/contracts/catalog'
import { createUnit, listUnits } from '@/lib/server/services/catalog'

// GET /api/v1/units — the whole unit master, unpaginated on purpose: units are the small
// reference table AGENTS.md allows client-side paging for. Every product form, purchase
// line and transfer screen needs the complete list to name a unit; a cursor there is
// ceremony.
export const GET = apiRoute({ permission: 'products.view' }, async () => ({ data: await listUnits() }))

// POST /api/v1/units
export const POST = apiRoute(
  { body: unitCreateSchema, permission: 'products.manage', idempotent: true },
  async ({ body, principal }) => ({ status: 201, data: await createUnit(principal, body as UnitCreateInput) }),
)
