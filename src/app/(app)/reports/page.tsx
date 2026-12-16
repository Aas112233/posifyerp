import { Suspense } from "react";
import { ReportsHub } from "@/components/reports/reports-hub";
import { Skeleton } from "@/components/ui/skeleton";

// `/reports` — the report catalogue.
//
// This page rendered `ModulePending` while the module had no service and no route behind it. It has
// both now: `GET /api/v1/reports` answers with the seventeen catalogue entries, each carrying the
// grant that unlocks it and the roles holding it, and `GET /api/v1/reports/[report]` runs one.
// Nothing on this screen is computed in the browser.
//
// Suspense is required because the hub reads the area filter from `useSearchParams`, which is a
// client-only value under `cacheComponents`.

function HubFallback() {
  return (
    <div className="flex flex-col gap-3">
      <div className="h-10 w-64 animate-pulse rounded-md bg-muted/70" />
      <div className="flex gap-1.5">
        {[0, 1, 2, 3, 4, 5].map((index) => (
          <Skeleton key={index} className="h-7 w-24 rounded-full" />
        ))}
      </div>
      {[0, 1, 2].map((index) => (
        <Skeleton key={index} className="h-40 w-full rounded-xl" />
      ))}
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<HubFallback />}>
      <ReportsHub />
    </Suspense>
  );
}
