import { SuppliersScreen } from '@/components/screens/suppliers-screen'

// The supplier master. A static shell: the rows come from the API through
// `SuppliersScreen`, so nothing here reads the session or the database at render
// time and no <Suspense> boundary is needed under `cacheComponents`.
export default function Page() {
  return <SuppliersScreen />
}
