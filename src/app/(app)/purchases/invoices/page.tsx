import { PurchaseInvoicesScreen } from '@/components/screens/purchase-invoices-screen'

// Purchase invoices — the delivery, the stock and the payable in one document. A static shell: the
// screen reads /api/v1/purchases/invoices in the browser, so this file stays renderable with no
// database and needs no <Suspense> boundary under `cacheComponents: true`.
export default function Page() {
  return <PurchaseInvoicesScreen />
}
