import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { unitPatchSchema, type UnitPatchInput } from '@/lib/server/contracts/catalog'
import { deleteUnit, updateUnit } from '@/lib/server/services/catalog'

function readId(params: Record<string, string>): string {
  const result = z.string().uuid().safeParse(params.id)
  if (!result.success) throw new ApiError('VALIDATION_ERROR', 'That unit id is not valid.')
  return result.data
}

// PATCH /api/v1/units/:id — renaming is safe; moving the base flag with stock on it is not,
// and the service says so in the shop's words.
export const PATCH = apiRoute({ body: unitPatchSchema, permission: 'products.manage' }, async ({ params, body, principal }) => ({
  data: await updateUnit(principal, readId(params), body as UnitPatchInput),
}))

// DELETE /api/v1/units/:id — only reachable for a unit no product has ever packed in.
export const DELETE = apiRoute({ permission: 'products.manage' }, async ({ params, principal }) => ({
  data: await deleteUnit(principal, readId(params)),
}))
