import { Suspense } from "react";

import { SalesReturnsScreen } from "@/components/screens/sales-returns-screen";

// Returns, on the server's terms. Like the counter this is a client screen over `/api/v1` —
// the picker is interactive per selected receipt, so there is no server read and no Suspense
// boundary. Nothing on this screen can state a refund amount: the POST carries item ids and
// quantities, and the money arrives only in the server's answer.
//
// Suspense is required because the screen reads the optional `?receipt=` prefill from
// `useSearchParams`, a client-only value under `cacheComponents`.

function ReturnsFallback() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true">
      <div className="h-6 w-40 animate-pulse rounded-md bg-muted" />
      <div className="h-9 w-full max-w-80 animate-pulse rounded-md bg-muted" />
      <div className="h-64 w-full animate-pulse rounded-lg bg-muted" />
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<ReturnsFallback />}>
      <SalesReturnsScreen />
    </Suspense>
  );
}
