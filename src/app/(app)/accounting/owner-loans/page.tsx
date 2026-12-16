import { OwnerLoansScreen } from "@/components/screens/owner-loans-screen"

// `/accounting/owner-loans` — money the owner moved in or out. Static shell; the window is read
// client-side from /api/v1/owner-loans.
export default function Page() {
  return <OwnerLoansScreen />
}
