import { CountsScreen } from "@/components/screens/counts-screen"

// `/inventory/counts` — the sheets, not their lines.
//
// A static shell: the list arrives page by page from /api/v1/inventory/counts, so nothing here reads
// the session or the database at render time and no Suspense boundary is needed under
// cacheComponents. Line-level detail lives on the sheet itself at /inventory/counts/[id], because a
// page of sheets holding every line of every sheet is a page that grows with how often the shop
// counts.
export default function Page() {
  return <CountsScreen />
}
