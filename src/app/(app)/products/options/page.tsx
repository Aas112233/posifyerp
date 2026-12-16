import { ModulePending } from "@/components/shared/module-pending";

export default function Page() {
  return (
    <ModulePending
      title="Option Templates"
      description="Reusable variant option sets."
      tables={["product_option_templates"]}
      needs="No route serves this table yet — add a service and /api/v1/product-options, then a ServerTable page."
    />
  );
}
