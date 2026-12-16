import { SupplierBillsScreen } from '@/components/screens/supplier-bills-screen'

// Supplier bills — the payables the purchase invoices create. A static shell: the screen reads
// /api/v1/purchases/bills in the browser, so no dynamic data is resolved while this page renders.
export default function Page() {
  return <SupplierBillsScreen />
}
