import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { brandPatchSchema, type BrandPatchInput } from '@/lib/server/contracts/catalog'
import { deleteBrand, updateBrand } from '@/lib/server/services/catalog'

function readId(params: Record<string, string>): string {
  const result = z.string().uuid().safeParse(params.id)
  if (!result.success) throw new ApiError('VALIDATION_ERROR', 'That brand id is not valid.')
  return result.data
}

export const PATCH = apiRoute({ body: brandPatchSchema, permission: 'products.manage' }, async ({ params, body, principal }) => ({
  data: await updateBrand(principal, readId(params), body as BrandPatchInput),
}))

export const DELETE = apiRoute({ permission: 'products.manage' }, async ({ params, principal }) => ({
  data: await deleteBrand(principal, readId(params)),
}))
