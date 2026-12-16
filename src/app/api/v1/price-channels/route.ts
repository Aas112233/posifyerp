import { apiRoute } from '@/lib/server/http/route'
import { priceChannelCreateSchema, type PriceChannelCreateInput } from '@/lib/server/contracts/catalog'
import { createPriceChannel, listPriceChannels } from '@/lib/server/services/catalog'

// GET /api/v1/price-channels — archived lists included: an old sale still names its
// channel, and a screen showing it must resolve the name rather than show a bare code.
// Writes to this master move prices at the counter, so they sit behind settings, not
// products: creating a list does not yet price anything — the product rows do.
export const GET = apiRoute({ permission: 'products.view' }, async () => ({ data: await listPriceChannels() }))

export const POST = apiRoute(
  { body: priceChannelCreateSchema, permission: 'settings.manage', idempotent: true },
  async ({ body, principal }) => ({ status: 201, data: await createPriceChannel(principal, body as PriceChannelCreateInput) }),
)
