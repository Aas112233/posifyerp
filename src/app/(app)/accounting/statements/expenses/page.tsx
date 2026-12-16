import Link from "next/link";

import { ModulePending } from "@/components/shared/module-pending";

// The fiction is gone. What replaces it is the honest state plus the door that actually works: this
// statement's numbers are already computed from real rows by the `expenses-by-category` report, so the
// operator is sent there rather than shown a card of made-up totals, and the screen does not claim
// the backend is missing when it is not.
export default function Page() {
  return (
    <div className="flex flex-col gap-3">
      <ModulePending
        title="Expenses Statement"
        description="What was spent, grouped by category, over a period."
        stage="rebuilding"
        needs="the figures are live behind /reports/expenses-by-category. A statement page should present the same read for a fiscal period rather than re-adding expenses in the browser."
      />
      <Link
        href="/reports/expenses-by-category"
        className="w-fit text-sm font-medium underline underline-offset-4 hover:text-foreground text-muted-foreground"
      >
        Open the live Expenses by Category report instead →
      </Link>
    </div>
  );
}