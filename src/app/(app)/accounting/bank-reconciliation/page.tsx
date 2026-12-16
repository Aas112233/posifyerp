import { ModulePending } from "@/components/shared/module-pending";

export default function Page() {
  return (
    <ModulePending
      title="Bank Reconciliation"
      description="Match the statement against the cash book."
      tables={["accounts", "journal_entries"]}
    />
  );
}
