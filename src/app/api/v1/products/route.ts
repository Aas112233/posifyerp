import { apiRoute } from '@/lib/server/http/route'
import { productCreateSchema, productQuerySchema, type ProductCreateInput, type ProductQuery } from '@/lib/server/contracts/products'
import { createProduct, listProducts } from '@/lib/server/services/products'

// GET /api/v1/products?limit=&cursor=&q=&categoryId=&brandId=&status=&saleable=&purchasable=&rawMaterial=
//
// Keyset page of the catalog with the caller's branch stock on each row. `products.view`
// is the gate: the price and cost columns are management figures, and the till never lists
// the catalog this way — it searches through /api/v1/pos/catalog, which is the branch-
// filtered, active-only view of the same tables.
export const GET = apiRoute({ search: productQuerySchema, permission: 'products.view' }, async ({ search, principal }) => {
  const page = await listProducts(principal, search as ProductQuery)
  return { data: page.rows, meta: { hasMore: page.hasMore, nextCursor: page.nextCursor, pageSize: page.rows.length } }
})

// POST /api/v1/products — idempotent: the catalog form can be double-submitted on a
// impatient click, and a product filed twice is two SKUs fighting over one barcode.
export const POST = apiRoute(
  {
    body: productCreateSchema,
    permission: 'products.manage',
    idempotent: true,
    rate: { scope: 'product-create', limit: 60, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({ status: 201, data: await createProduct(principal, body as ProductCreateInput) }),
)
