import { apiRoute } from '@/lib/server/http/route'
import { brandCreateSchema, type BrandCreateInput } from '@/lib/server/contracts/catalog'
import { createBrand, listBrands } from '@/lib/server/services/catalog'

// GET /api/v1/brands — small master, unpaginated (see /api/v1/units).
export const GET = apiRoute({ permission: 'products.view' }, async () => ({ data: await listBrands() }))

export const POST = apiRoute(
  { body: brandCreateSchema, permission: 'products.manage', idempotent: true },
  async ({ body, principal }) => ({ status: 201, data: await createBrand(principal, body as BrandCreateInput) }),
)
