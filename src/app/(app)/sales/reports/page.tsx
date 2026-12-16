import Link from "next/link";

import { ModulePending } from "@/components/shared/module-pending";

// This is the nav item called "Till Reports". Its aggregates are not missing — they are the sales group of
// the reports module (`sales-summary`, by product, by category, by payment method, by cashier, by hour),
// computed from the real `sales` / `sale_items` / `sale_returns` rows, with period pickers, grouping and
// CSV export already built.
//
// So this page does not re-aggregate them. A second sales summary on the same tables would be a second
// answer to one question, and the two would disagree the first time one of them filtered differently.
// What is genuinely missing here is a sales-desk presentation of its own; until then, the door that works
// is the live report.
export default function Page() {
  return (
    <div className="flex flex-col gap-3">
      <ModulePending
        title="Sales Reports"
        description="Aggregates over the sales ledger."
        stage="rebuilding"
        needs="the numbers already exist behind /reports?group=sales — running on the real sales, sale_items and sale_returns tables, with period, branch, cashier and tender filters. What is missing here is a sales-desk presentation of them, not the data."
      />
      <Link
        href="/reports?group=sales"
        className="w-fit text-sm font-medium underline underline-offset-4 hover:text-foreground text-muted-foreground"
      >
        Open the live sales reports instead →
      </Link>
    </div>
  );
}
