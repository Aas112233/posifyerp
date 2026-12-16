import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { priceChannelPatchSchema, type PriceChannelPatchInput } from '@/lib/server/contracts/catalog'
import { updatePriceChannel } from '@/lib/server/services/catalog'

function readId(params: Record<string, string>): string {
  const result = z.string().uuid().safeParse(params.id)
  if (!result.success) throw new ApiError('VALIDATION_ERROR', 'That price channel id is not valid.')
  return result.data
}

// PATCH /api/v1/price-channels/:id — name, note, status. The CODE is immutable: it is the
// key sitting on product prices and past sales, and rewriting it would relabel history.
// There is no DELETE: retiring (status: "archived") stops the list pricing while keeping
// every old document resolvable.
export const PATCH = apiRoute({ body: priceChannelPatchSchema, permission: 'settings.manage' }, async ({ params, body, principal }) => ({
  data: await updatePriceChannel(principal, readId(params), body as PriceChannelPatchInput),
}))
