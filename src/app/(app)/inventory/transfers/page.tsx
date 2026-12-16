import { TransfersScreen } from "@/components/screens/transfers-screen"

// `/inventory/transfers` — moves that have happened.
//
// A static shell: the rows arrive page by page from /api/v1/inventory/transfers through
// TransfersScreen, so nothing here reads the session or the database at render time and no Suspense
// boundary is needed under cacheComponents. The same component backs /inventory/requests with the
// other intent — see the note there.
export default function Page() {
  return <TransfersScreen mode="execute" />
}
