import { PosSetupScreen } from "@/components/pos/pos-setup-screen";

// Till configuration, on the terminal endpoints. Like the counter, this is a client screen:
// the list is small enough to hold whole (a branch has a handful of tills), and every value is
// read from and written to `/api/v1/pos/terminals*`. There is no server read, hence no Suspense
// boundary, and there is no delete — a till that printed receipts is retired, not erased.

export default function Page() {
  return <PosSetupScreen />;
}
