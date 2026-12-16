import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { categoryPatchSchema, type CategoryPatchInput } from '@/lib/server/contracts/catalog'
import { deleteCategory, updateCategory } from '@/lib/server/services/catalog'

function readId(params: Record<string, string>): string {
  const result = z.string().uuid().safeParse(params.id)
  if (!result.success) throw new ApiError('VALIDATION_ERROR', 'That category id is not valid.')
  return result.data
}

// PATCH /api/v1/categories/:id — re-parenting is checked for cycles by the service;
// a tree that contains itself would hang every screen that walks it.
export const PATCH = apiRoute({ body: categoryPatchSchema, permission: 'products.manage' }, async ({ params, body, principal }) => ({
  data: await updateCategory(principal, readId(params), body as CategoryPatchInput),
}))

export const DELETE = apiRoute({ permission: 'products.manage' }, async ({ params, principal }) => ({
  data: await deleteCategory(principal, readId(params)),
}))
