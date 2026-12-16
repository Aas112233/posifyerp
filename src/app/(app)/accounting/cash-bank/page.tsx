import { ModulePending } from "@/components/shared/module-pending";

export default function Page() {
  return (
    <ModulePending
      title="Cash & Bank"
      description="Cash and bank account balances."
      tables={["accounts", "journal_entries"]}
    />
  );
}
