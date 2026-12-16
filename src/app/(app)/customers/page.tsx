import { ModulePending } from "@/components/shared/module-pending";

export default function Page() {
  return (
    <ModulePending
      title="Customers"
      description="The customer register."
      tables={["customers"]}
    />
  );
}
