import { apiRoute } from '@/lib/server/http/route'
import { listStockLocations } from '@/lib/server/services/branches'

// GET /api/v1/inventory/locations
//
// The locations register behind /inventory/warehouses: every branch, and for the session's own branch the
// stock facts that make it a location rather than a name — products tracked here, how many hold stock, and
// when stock last moved. Other branches answer `null` for those three, because a stock figure is never read
// across branches (see services/inventory.ts and docs/inventory-warehouses.md).
//
// No money, by the same rule that keeps cost off every other stock screen.
export const GET = apiRoute(
  {
    permission: 'inventory.view',
  },
  async ({ principal }) => ({ data: await listStockLocations(principal) }),
)
