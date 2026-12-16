import { ModulePending } from "@/components/shared/module-pending";

// This page rendered invented rows in a real-looking table. Removing them is not a step backwards:
// a screen that says the data is not on the server yet costs credibility, a screen that shows a
// fictional balance costs the shop a decision made on it.
export default function Page() {
  return (
    <ModulePending
      title="Changes in Equity"
      description="Opening equity, owner drawings and loans, closing equity."
      tables={["accounts", "owner_loans", "journal_lines"]}
      needs="a period read over the equity accounts and owner_loans. The demo version of this page printed an equity roll-forward that had no ledger behind it."
    />
  );
}