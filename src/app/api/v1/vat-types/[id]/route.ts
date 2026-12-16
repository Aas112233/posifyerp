import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { vatTypePatchSchema, type VatTypePatchInput } from '@/lib/server/contracts/catalog'
import { deleteVatType, updateVatType } from '@/lib/server/services/catalog'

function readId(params: Record<string, string>): string {
  const result = z.string().uuid().safeParse(params.id)
  if (!result.success) throw new ApiError('VALIDATION_ERROR', 'That VAT type id is not valid.')
  return result.data
}

// PATCH /api/v1/vat-types/:id — the rate lives here and nowhere else; already-issued
// documents keep their snapshot, so an edit re-prices the future without rewriting paper.
export const PATCH = apiRoute({ body: vatTypePatchSchema, permission: 'settings.manage' }, async ({ params, body, principal }) => ({
  data: await updateVatType(principal, readId(params), body as VatTypePatchInput),
}))

export const DELETE = apiRoute({ permission: 'settings.manage' }, async ({ params, principal }) => ({
  data: await deleteVatType(principal, readId(params)),
}))
