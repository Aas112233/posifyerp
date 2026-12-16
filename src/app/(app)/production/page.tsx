import { ProductionScreen } from "@/components/screens/production-screen"

// `/production` — the batch register. Static shell; the page is read client-side from
// /api/v1/production/batches. What this screen deliberately does not do (move stock) is explained in
// docs/production-batches.md; the recipes half of this module is still class E and stays a placeholder.
export default function Page() {
  return <ProductionScreen />
}
