import { TransfersScreen } from "@/components/screens/transfers-screen"

// `/inventory/requests` — stock a branch has asked for and the origin has not answered yet.
//
// Same list, same columns, same detail sheet as /inventory/transfers: a request is a row of
// `stock_transfers` in the `requested` state, and approving it is what posts both legs. What differs
// is the intent the page opens with (ask, rather than report a move) and the tab it starts on, so the
// two pages are one component with a mode rather than two tables that have to be kept in step.
export default function Page() {
  return <TransfersScreen mode="request" />
}
