import { apiRoute } from '@/lib/server/http/route'
import { categoryCreateSchema, type CategoryCreateInput } from '@/lib/server/contracts/catalog'
import { createCategory, listCategories } from '@/lib/server/services/catalog'

// GET /api/v1/categories — small master, unpaginated (see /api/v1/units for why).
export const GET = apiRoute({ permission: 'products.view' }, async () => ({ data: await listCategories() }))

export const POST = apiRoute(
  { body: categoryCreateSchema, permission: 'products.manage', idempotent: true },
  async ({ body, principal }) => ({ status: 201, data: await createCategory(principal, body as CategoryCreateInput) }),
)
