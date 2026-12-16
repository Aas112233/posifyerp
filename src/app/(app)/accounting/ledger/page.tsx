import { LedgerScreen } from "@/components/screens/ledger-screen"

// `/accounting/ledger` — one account, one window, with what it was brought forward at.
//
// A static shell. The window is chosen on the screen rather than in the URL because the brought-forward
// figure is a different number for every start date, and a link that silently picked one would be
// printing a balance nobody asked for.
export default function Page() {
  return <LedgerScreen />
}
