import { ModulePending } from "@/components/shared/module-pending";

export default function Page() {
  return (
    <ModulePending
      title="Coupons"
      description="Discount codes and their usage."
      tables={["coupons"]}
    />
  );
}
