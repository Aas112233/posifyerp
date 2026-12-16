import { TrialBalanceScreen } from "@/components/screens/trial-balance-screen"

// `/accounting/trial-balance` — the two columns that have to agree.
//
// A static shell. The statement is one aggregate over every journal line up to the chosen day, asked for
// when the operator opens the screen; the "balanced" verdict is that same statement's own comparison, so
// it cannot contradict the rows beside it.
export default function Page() {
  return <TrialBalanceScreen />
}
