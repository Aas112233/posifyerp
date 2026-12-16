import { ModulePending } from "@/components/shared/module-pending";

// This page rendered invented rows in a real-looking table. Removing them is not a step backwards:
// a screen that says the data is not on the server yet costs credibility, a screen that shows a
// fictional balance costs the shop a decision made on it.
export default function Page() {
  return (
    <ModulePending
      title="Data Reliability"
      description="The checks that say whether the numbers on the other screens can be trusted."
      tables={["journal_lines", "stock_levels", "stock_movements"]}
      needs="a bounded set of integrity checks — an unbalanced posting, negative on-hand, a movement with no document behind it — each one indexed query, reported with the moment it ran and the rows it found. The card grid it replaces always rendered the same green ticks."
    />
  );
}