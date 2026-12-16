import Link from "next/link";

import { ModulePending } from "@/components/shared/module-pending";

// What customers owe is already computed and aged by the `receivables-aging` report from the credit terms
// on real sale documents, so the balances are not missing.
//
// What this screen would add over the report is the verb: recording a payment against a specific
// invoice. That needs a write endpoint, not another read — and until it exists the page points at the
// numbers rather than restating them, because an aging table copied here would disagree with the report
// the moment one of them chose a different as-of date.
export default function Page() {
  return (
    <div className="flex flex-col gap-3">
      <ModulePending
        title="Receivables"
        description="What customers owe the shop."
        stage="rebuilding"
        needs="the balances and their aging already exist behind /reports/receivables-aging. Missing here is the other half: an endpoint to record a payment against a specific credit sale, which is a write the backend does not have yet."
      />
      <Link
        href="/reports/receivables-aging"
        className="w-fit text-sm font-medium underline underline-offset-4 hover:text-foreground text-muted-foreground"
      >
        Open the live receivables aging instead →
      </Link>
    </div>
  );
}
