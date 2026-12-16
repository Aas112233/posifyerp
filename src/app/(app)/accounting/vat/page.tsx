import { VatScreen } from "@/components/screens/vat-screen"

// `/accounting/vat` — the tax master. Static shell; the list is read client-side from /api/v1/vat-types.
export default function Page() {
  return <VatScreen />
}
