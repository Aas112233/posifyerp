import { ProductsScreen } from '@/components/screens/products-screen'

// The product master. A static shell: the rows arrive from `GET /api/v1/products` through
// `ProductsScreen`, so nothing here reads the session or the database at render time and no
// <Suspense> boundary is needed under `cacheComponents` — the same shape as `/suppliers`.
export default function Page() {
  return <ProductsScreen />
}
