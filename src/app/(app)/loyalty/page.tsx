import { LoyaltyScreen } from "@/components/screens/loyalty-screen"

// `/loyalty` — the points register, on /api/v1/loyalty.
// The ledger is append-only by database trigger, and points are still not awarded by the till: docs/loyalty.md
export default function Page() {
  return <LoyaltyScreen />
}
