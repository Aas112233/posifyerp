import { BatchesScreen } from "@/components/screens/batches-screen"

// `/production/batches` — the batch register, moved here when /production became the order queue.
// A batch is the label on the box; an order is the run that filled it. Two records, two pages.
export default function Page() {
  return <BatchesScreen />
}
