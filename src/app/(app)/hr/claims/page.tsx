import { ModulePending } from "@/components/shared/module-pending";

export default function Page() {
  return (
    <ModulePending
      title="Claims"
      description="Expense claims by staff."
      tables={["hr_claims"]}
    />
  );
}
