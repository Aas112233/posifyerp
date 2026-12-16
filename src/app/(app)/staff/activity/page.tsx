import { ModulePending } from "@/components/shared/module-pending";

// This page rendered invented rows in a real-looking table. Removing them is not a step backwards:
// a screen that says the data is not on the server yet costs credibility, a screen that shows a
// fictional balance costs the shop a decision made on it.
export default function Page() {
  return (
    <ModulePending
      title="Activity Log"
      description="Who did what across your store."
      tables={["activity_log", "pos_audit_events", "staff"]}
      needs="GET /api/v1/staff/activity — a keyset page over activity_log, scoped to what the caller is allowed to know about. An audit trail that shows a Cashier every colleague's actions is a different product from the one being built."
    />
  );
}