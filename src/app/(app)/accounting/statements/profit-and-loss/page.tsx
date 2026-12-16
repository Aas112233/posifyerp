import Link from "next/link";

import { ModulePending } from "@/components/shared/module-pending";

// The fiction is gone. What replaces it is the honest state plus the door that actually works: this
// statement's numbers are already computed from real rows by the `profit-loss` report, so the
// operator is sent there rather than shown a card of made-up totals, and the screen does not claim
// the backend is missing when it is not.
export default function Page() {
  return (
    <div className="flex flex-col gap-3">
      <ModulePending
        title="Profit & Loss"
        description="Income, cost of goods and expenses over a period."
        stage="rebuilding"
        needs="the numbers on this statement already exist behind /reports/profit-loss — running on the real sales, sale_items and expense tables. What is missing here is a statement-shaped presentation of them, on its own period picker."
      />
      <Link
        href="/reports/profit-loss"
        className="w-fit text-sm font-medium underline underline-offset-4 hover:text-foreground text-muted-foreground"
      >
        Open the live Profit & Loss report instead →
      </Link>
    </div>
  );
}