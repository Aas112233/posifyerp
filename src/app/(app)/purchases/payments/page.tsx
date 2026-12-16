import { SupplierPaymentsScreen } from '@/components/screens/supplier-payments-screen'

// Supplier payments — money leaving the shop. A static shell: the screen reads bills and their
// payment history from /api/v1/purchases in the browser, so nothing here needs the session.
export default function Page() {
  return <SupplierPaymentsScreen />
}
