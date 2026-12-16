import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { getProduct, updateProduct } from '@/lib/server/services/products'
import { productPatchSchema, type ProductPatchInput } from '@/lib/server/contracts/products'

function readId(params: Record<string, string>): string {
  const result = z.string().uuid().safeParse(params.id)
  if (!result.success) throw new ApiError('VALIDATION_ERROR', 'That product id is not valid.')
  return result.data
}

// GET /api/v1/products/:id — the whole record: units, channel prices, thresholds, VAT.
export const GET = apiRoute({ permission: 'products.view' }, async ({ params, principal }) => ({
  data: await getProduct(principal, readId(params)),
}))

// PATCH /api/v1/products/:id
//
// Scalars patch, the three grids replace-if-present. Archiving is THIS call with
// { status: "archived" } — there is no DELETE endpoint for a product, because a product
// with sales behind it is referenced by legal documents, and the ones without are rare
// enough that a status flag is the honest interface. (AGENTS.md: void is not delete.)
export const PATCH = apiRoute(
  { body: productPatchSchema, permission: 'products.manage', rate: { scope: 'product-update', limit: 120, windowMs: 60_000 } },
  async ({ params, body, principal }) => ({
    data: await updateProduct(principal, readId(params), body as ProductPatchInput),
  }),
)
