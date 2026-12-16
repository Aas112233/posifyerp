import { PurchaseOrdersScreen } from '@/components/screens/purchase-orders-screen'

// Purchase orders. A static shell: the rows come from /api/v1/purchases/orders through
// `PurchaseOrdersScreen`, which fetches in the browser, so nothing here reads the session or the
// database at render time and no <Suspense> boundary is needed under `cacheComponents: true`.
export default function Page() {
  return <PurchaseOrdersScreen />
}
