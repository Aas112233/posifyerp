import Link from "next/link";

import { ModulePending } from "@/components/shared/module-pending";

// What is owed to suppliers is already answered twice over real rows: the `payables-aging` report ages it,
// and /purchases/payments is where a payment against an invoice is actually recorded.
//
// So this page has neither job left to do — it would only re-state an aging table here, on a different
// as-of date, and be believed less when the two disagreed. The remaining gap, stated honestly, is a single
// supplier-by-supplier balance screen with the payment action inline.
export default function Page() {
  return (
    <div className="flex flex-col gap-3">
      <ModulePending
        title="Payables"
        description="What the shop owes suppliers."
        stage="rebuilding"
        needs="the aging is behind /reports/payables-aging and payments are recorded at /purchases/payments. What is missing here is one supplier-by-supplier balance view with the payment action beside it."
      />
      <div className="flex flex-wrap gap-4">
        <Link
          href="/reports/payables-aging"
          className="w-fit text-sm font-medium underline underline-offset-4 hover:text-foreground text-muted-foreground"
        >
          Open the live payables aging →
        </Link>
        <Link
          href="/purchases/payments"
          className="w-fit text-sm font-medium underline underline-offset-4 hover:text-foreground text-muted-foreground"
        >
          Record a supplier payment at Purchases → Payments →
        </Link>
      </div>
    </div>
  );
}
