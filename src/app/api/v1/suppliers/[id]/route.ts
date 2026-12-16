import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { supplierPatchSchema, type SupplierPatchInput } from '@/lib/server/contracts/suppliers'
import { deleteSupplier, getSupplier, updateSupplier } from '@/lib/server/services/suppliers'

// GET    /api/v1/suppliers/:id
// PATCH  /api/v1/suppliers/:id
// DELETE /api/v1/suppliers/:id
function readId(params: Record<string, string>): string {
  const result = z.string().uuid().safeParse(params.id)
  if (!result.success) throw new ApiError('VALIDATION_ERROR', 'That supplier id is not valid.')
  return result.data
}

export const GET = apiRoute({ permission: 'purchasing.view' }, async ({ params, principal }) => ({
  data: await getSupplier(principal, readId(params)),
}))

export const PATCH = apiRoute({ body: supplierPatchSchema, permission: 'purchasing.manage' }, async ({ params, body, principal }) => ({
  data: await updateSupplier(principal, readId(params), body as SupplierPatchInput),
}))

// A supplier with any document behind it cannot be deleted: the invoice in somebody's file still has
// to be able to say who it came from. The service refuses with the counts and points at retirement.
export const DELETE = apiRoute({ permission: 'purchasing.manage' }, async ({ params, principal }) => ({
  data: await deleteSupplier(principal, readId(params)),
}))
