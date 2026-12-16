import { ModulePending } from "@/components/shared/module-pending";

// This page rendered invented rows in a real-looking table. Removing them is not a step backwards:
// a screen that says the data is not on the server yet costs credibility, a screen that shows a
// fictional balance costs the shop a decision made on it.
export default function Page() {
  return (
    <ModulePending
      title="Cash Book"
      description="Every cash and bank movement in a period, in date order."
      tables={["cash_movements", "sale_payments", "expenses", "owner_loans"]}
      needs="GET /api/v1/accounting/cash-book?from=&to= — one bounded period (the reports contract's 366-day cap applies app-wide), opening balance plus movements, closed periods read-only."
    />
  );
}