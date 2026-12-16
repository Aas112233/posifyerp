import { OpeningScreen } from "@/components/screens/opening-screen"

// `/inventory/opening` — the first quantity a branch records for a product.
//
// A static shell: the form writes through `POST /api/v1/inventory/opening` and the list below it
// reads `GET /api/v1/inventory/movements?type=opening` a keyset page at a time, so nothing here
// touches the session or the database at render time and no Suspense boundary is needed under
// cacheComponents. The route refuses once a stock record exists, which is the rule the screen
// explains rather than bypasses.
export default function Page() {
  return <OpeningScreen />
}
