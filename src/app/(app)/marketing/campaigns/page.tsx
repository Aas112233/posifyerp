import { ModulePending } from "@/components/shared/module-pending";

export default function Page() {
  return (
    <ModulePending
      title="Campaigns"
      description="Outbound campaigns."
      tables={["campaigns"]}
    />
  );
}
