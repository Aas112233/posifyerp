import { ModulePending } from "@/components/shared/module-pending";

export default function Page() {
  return (
    <ModulePending
      title="Segments"
      description="Rule-based customer segments."
      tables={["customer_segments"]}
    />
  );
}
