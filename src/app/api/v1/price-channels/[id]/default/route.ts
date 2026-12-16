import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { makeChannelDefault } from '@/lib/server/services/catalog'

function readId(params: Record<string, string>): string {
  const result = z.string().uuid().safeParse(params.id)
  if (!result.success) throw new ApiError('VALIDATION_ERROR', 'That price channel id is not valid.')
  return result.data
}

// POST /api/v1/price-channels/:id/default — moving the shelf designation. Its own verb
// because it re-prices every customer without a channel at the counter the moment it
// lands: one command, one audit action, no silent side effect inside a PATCH.
export const POST = apiRoute({ permission: 'settings.manage' }, async ({ params, principal }) => ({
  data: await makeChannelDefault(principal, readId(params)),
}))
