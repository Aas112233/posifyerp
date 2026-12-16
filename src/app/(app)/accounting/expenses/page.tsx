import { ExpensesScreen } from "@/components/screens/expenses-screen"

// `/accounting/expenses` — the money that left the till.
//
// A static shell: the rows arrive page by page from /api/v1/expenses through ExpensesScreen, so
// nothing here reads the session or the database at render time and no Suspense boundary is needed
// under cacheComponents. The same shape as /inventory/transfers and /products.
export default function Page() {
  return <ExpensesScreen />
}
