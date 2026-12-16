import { ModulePending } from "@/components/shared/module-pending";

export default function Page() {
  return (
    <ModulePending
      title="Raw Materials"
      description="Materials consumed by production."
      tables={["products", "product_batches"]}
    />
  );
}
