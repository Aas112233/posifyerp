import { AdjustmentsScreen } from "@/components/screens/adjustments-screen"

// `/inventory/adjustments` — the corrections, and the decision a pending one is waiting for.
//
// A static shell: the rows arrive page by page from /api/v1/inventory/adjustments through
// AdjustmentsScreen, so nothing here reads the session or the database at render time and no Suspense
// boundary is needed under cacheComponents. The screen owns the tabs, the create dialog and the sheet
// that approves or declines; this file only says which page this is.
export default function Page() {
  return <AdjustmentsScreen />
}
