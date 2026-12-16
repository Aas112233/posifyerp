import { apiRoute } from '@/lib/server/http/route'
import { stockProductSearchSchema, type StockProductSearchQuery } from '@/lib/server/contracts/inventory'
import { searchStockProducts } from '@/lib/server/services/inventory'

// GET /api/v1/inventory/products?q=&limit=
//
// The product picker for the stock documents: transfers, adjustments, counts and openings.
//
// WHY `inventory.view` AND NOT ONE OF THE TWO EXISTING CATALOG READS
//   `GET /api/v1/products` is `products.view`, which the Stock Keeper role does not hold — correctly,
//   because that read carries the cost column. `GET /api/v1/pos/catalog` is `pos.access`, which a
//   Stock Keeper does not hold either, and it deliberately offers only what a till may sell. The role
//   that raises every stock document therefore had no way to name a product on one. This is that
//   read: quantities and unit ids, no money.
//
// The answer carries no cursor on purpose (see the contract): a picker narrows its search rather than
// paging, and `hasMore` is the instruction to type another letter.
export const GET = apiRoute(
  { search: stockProductSearchSchema, permission: 'inventory.view', rate: { scope: 'stock-picker', limit: 240, windowMs: 60_000 } },
  async ({ search, principal }) => {
    const page = await searchStockProducts(principal, search as StockProductSearchQuery)
    return {
      data: page.rows,
      meta: {
        hasMore: page.hasMore,
        nextCursor: null,
        pageSize: page.rows.length,
      },
    }
  },
)
