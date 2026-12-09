import { Suspense } from "react";
import { ReportView } from "@/components/reports/report-view";
import { reports } from "@/lib/reports/catalog";

/**
 * Every catalogue entry gets a real prerendered page, so the shell knows the
 * pathname at build time and links to reports resolve from static HTML.
 */
export function generateStaticParams() {
  return reports.map((report) => ({ report: report.id }));
}

function ViewFallback() {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <div className="h-6 w-52 animate-pulse rounded-md bg-muted/70" />
        <div className="h-8 w-44 animate-pulse rounded-lg bg-muted/70" />
      </div>
      <div className="h-16 w-full animate-pulse rounded-xl bg-muted/50" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="h-20 animate-pulse rounded-xl bg-muted/50" />
        ))}
      </div>
      <div className="h-72 w-full animate-pulse rounded-xl bg-muted/50" />
    </div>
  );
}

/**
 * `/reports/[report]` is one screen for every report: the id comes from the URL,
 * the engine shapes the payload, the view renders it. Suspense is required
 * because ReportView reads its filter state from useSearchParams.
 */
export default function Page() {
  return (
    <Suspense fallback={<ViewFallback />}>
      <ReportView />
    </Suspense>
  );
}
