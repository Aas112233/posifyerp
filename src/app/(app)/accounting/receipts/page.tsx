import { ModulePending } from "@/components/shared/module-pending";

export default function Page() {
  return (
    <ModulePending
      title="Receipts"
      description="Money received, with the account it landed in."
      tables={["accounts", "journal_entries"]}
    />
  );
}
