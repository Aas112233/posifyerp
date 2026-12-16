import { ModulePending } from "@/components/shared/module-pending";

// This page rendered invented rows in a real-looking table. Removing them is not a step backwards:
// a screen that says the data is not on the server yet costs credibility, a screen that shows a
// fictional balance costs the shop a decision made on it.
export default function Page() {
  return (
    <ModulePending
      title="Cash Flow Statement"
      description="Where cash came from and where it went."
      tables={["cash_movements", "journal_lines", "sale_payments"]}
      needs="a statement read that classifies real movements into operating, investing and financing. Classifying them needs a column the schema does not carry yet, so this screen is a migration before it is a component."
    />
  );
}