import { ModulePending } from "@/components/shared/module-pending";

// This page rendered invented rows in a real-looking table. Removing them is not a step backwards:
// a screen that says the data is not on the server yet costs credibility, a screen that shows a
// fictional balance costs the shop a decision made on it.
export default function Page() {
  return (
    <ModulePending
      title="Balance Sheet"
      description="What the shop owns and owes on a date."
      tables={["accounts", "journal_lines", "fiscal_periods"]}
      needs="a period-picked statement read that derives each line from account balances as at the date. Assets must equal liabilities plus equity because the postings say so, not because the page wrote two matching numbers."
    />
  );
}