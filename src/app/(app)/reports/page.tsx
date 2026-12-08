import { Suspense } from "react";
import { ReportsHub } from "@/components/reports/reports-hub";
import { dailyHistory } from "@/lib/data/dashboard-analytics";

function HubFallback() {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <div className="h-6 w-40 animate-pulse rounded-md bg-muted/70" />
        <div className="h-8 w-60 animate-pulse rounded-lg bg-muted/70" />
      </div>
      <div className="h-7 w-96 animate-pulse rounded-full bg-muted/60" />
      <div className="h-64 animate-pulse rounded-xl bg-muted/50" />
      <div className="h-64 animate-pulse rounded-xl bg-muted/50" />
    </div>
  );
}

/**
 * The hub reads `?group=` with useSearchParams, which must sit behind a Suspense
 * boundary — without one the production build fails with
 * "Missing Suspense boundary with useSearchParams".
 */
export default function Page() {
  const history = dailyHistory("all");
  const range = {
    dataFrom: history[0]?.iso ?? "",
    dataTo: history[history.length - 1]?.iso ?? "",
  };

  return (
    <Suspense fallback={<HubFallback />}>
      <ReportsHub {...range} />
    </Suspense>
  );
}
