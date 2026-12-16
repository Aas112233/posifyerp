import { ModulePending } from "@/components/shared/module-pending";

export default function Page() {
  return (
    <ModulePending
      title="Promotions"
      description="Rules that change prices."
      tables={["promotions"]}
    />
  );
}
