import { WarehousesScreen } from "@/components/screens/warehouses-screen"

// `/inventory/warehouses` — the locations stock sits at, which in this schema are the branches.
// Static shell; the register is read client-side from /api/v1/inventory/locations.
export default function Page() {
  return <WarehousesScreen />
}
