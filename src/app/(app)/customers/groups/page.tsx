import { ModulePending } from "@/components/shared/module-pending";

export default function Page() {
  return (
    <ModulePending
      title="Groups"
      description="Customer groupings used by pricing."
      tables={["customer_groups"]}
    />
  );
}
