import { ModulePending } from "@/components/shared/module-pending";

export default function Page() {
  return (
    <ModulePending
      title="Fixed Assets"
      description="Assets held at cost, with depreciation."
      tables={["fixed_assets"]}
    />
  );
}
