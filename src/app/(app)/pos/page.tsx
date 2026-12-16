import { PosScreen } from "@/components/pos/pos-screen";

// The counter. A client screen end to end: the till is interactive state (cart, tenders, keypad)
// and every fact it shows is fetched from `/api/v1/pos/*` by that client — there is no server read
// here, so no Suspense boundary is needed. Sign-in, the terminal, the drawer, the catalogue and the
// sale all go through `src/lib/pos/api.ts`; nothing on this screen trusts the browser's arithmetic.

export default function Page() {
  return <PosScreen />;
}
