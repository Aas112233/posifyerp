import { PeriodsScreen } from "@/components/screens/periods-screen"

// `/accounting/periods` — open, close and reopen the windows documents may be dated into.
// Static shell; the calendar is read client-side from /api/v1/accounting-periods.
export default function Page() {
  return <PeriodsScreen />
}
