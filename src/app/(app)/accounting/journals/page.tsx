import { JournalsScreen } from "@/components/screens/journals-screen"

// `/accounting/journals` — the manual journal entries.
//
// A static shell; the page of entries, the posting dialog and the detail dialog all read the API
// themselves. Nothing here invents a figure: an entry with no lines cannot exist, and the totals on each
// row are the server's sum over that entry's own lines.
export default function Page() {
  return <JournalsScreen />
}
