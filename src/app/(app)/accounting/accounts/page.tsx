import { AccountsScreen } from "@/components/screens/accounts-screen"

// `/accounting/accounts` — the chart of accounts.
//
// A static shell: the chart arrives from /api/v1/accounts through AccountsScreen (client-side read), so
// nothing here touches the session or the database at render time and no Suspense boundary is needed
// under cacheComponents.
export default function Page() {
  return <AccountsScreen />
}
