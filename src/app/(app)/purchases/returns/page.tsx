import { PurchaseReturnsScreen } from '@/components/screens/purchase-returns-screen'

// Purchase returns — goods going back and the credit they earn. A static shell: the screen reads
// /api/v1/purchases/returns in the browser, so this page resolves no dynamic data at render time.
export default function Page() {
  return <PurchaseReturnsScreen />
}
