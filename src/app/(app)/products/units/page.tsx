import { UnitsScreen } from '@/components/screens/units-screen'

// The unit master. A static shell: the rows arrive whole from /api/v1/units through
// UnitsScreen, so nothing here reads the session or the database at render time and no
// Suspense boundary is needed under cacheComponents — the same shape as /suppliers.
export default function Page() {
  return <UnitsScreen />
}
