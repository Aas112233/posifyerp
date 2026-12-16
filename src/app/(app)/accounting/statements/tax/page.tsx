import Link from "next/link";

import { ModulePending } from "@/components/shared/module-pending";

// VAT collected and suffered is already computed from real rows by the `tax-summary` report, from
// `sales`, `sale_items` and `purchase_invoice_items` with the rate snapshotted on each document — which is
// the only defensible basis, because a rate changed afterwards must not re-write history.
//
// What this screen would add is the filing view: one period, output less input, ready to transcribe onto
// a return. That is a presentation of the same figures, so it is not rebuilt here at the cost of a second
// answer.
export default function Page() {
  return (
    <div className="flex flex-col gap-3">
      <ModulePending
        title="Tax Statement"
        description="VAT collected and paid, per period."
        stage="rebuilding"
        needs="the figures already exist behind /reports/tax-summary, computed from the rate each document was issued at. What is missing here is the filing layout — output less input for one chosen period."
      />
      <Link
        href="/reports/tax-summary"
        className="w-fit text-sm font-medium underline underline-offset-4 hover:text-foreground text-muted-foreground"
      >
        Open the live VAT summary instead →
      </Link>
    </div>
  );
}
