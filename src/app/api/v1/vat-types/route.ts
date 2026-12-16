import { apiRoute } from '@/lib/server/http/route'
import { vatTypeCreateSchema, type VatTypeCreateInput } from '@/lib/server/contracts/catalog'
import { createVatType, listVatTypes } from '@/lib/server/services/catalog'

// GET /api/v1/vat-types — THE tax master. Every picker in the app (product, till, sale,
// purchase, settings) reads this list instead of typing a percentage, so "Standard" means
// one number everywhere and a rate change is one edit on one row. Documents snapshot the
// type and rate at issue time; this list drives tomorrow's paper, never yesterday's.
export const GET = apiRoute({ permission: 'products.view' }, async () => ({ data: await listVatTypes() }))

export const POST = apiRoute(
  { body: vatTypeCreateSchema, permission: 'settings.manage', idempotent: true },
  async ({ body, principal }) => ({ status: 201, data: await createVatType(principal, body as VatTypeCreateInput) }),
)
