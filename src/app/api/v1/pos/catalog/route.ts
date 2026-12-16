import { apiRoute } from '@/lib/server/http/route'
import { tillCatalogSchema, type TillCatalogQuery } from '@/lib/server/contracts/pos'
import { tillCatalog } from '@/lib/server/services/till'

// GET /api/v1/pos/catalog — search what the counter can sell, with this branch's stock.
//
// `pos.access`, not `products.view`: the Cashier role that rings sales holds the counter grant
// and deliberately not the back-office product read — a grant that opens `/api/v1/products`
// would hand every cashier the cost column. This read is the till's own view instead: active,
// un-archived, this branch's stock, and no cost anywhere in the row.
//
// The rate limit is not suspicion of the cashier. This endpoint is called from a search box,
// and a search box on a laptop with a stuck key is a flood; the limit bounds the blast radius
// of an input device, which is exactly the kind of thing a shop discovers mid-queue.
export const GET = apiRoute(
  {
    search: tillCatalogSchema,
    permission: 'pos.access',
    rate: { scope: 'pos-catalog', limit: 240, windowMs: 60_000 },
  },
  async ({ search, principal }) => {
    const page = await tillCatalog(principal, search as TillCatalogQuery)
    return {
      data: page.rows,
      meta: {
        hasMore: page.hasMore,
        // No cursor, on purpose: a till does not page a search box, it narrows it. `hasMore`
        // is the instruction to type more characters, and `nextCursor: null` says so in the
        // response shape a client is already written to expect from every list here.
        nextCursor: null,
        pageSize: page.rows.length,
      },
    }
  },
)
