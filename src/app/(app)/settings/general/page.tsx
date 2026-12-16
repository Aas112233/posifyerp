import { ModulePending } from "@/components/shared/module-pending";

export default function Page() {
  return (
    <ModulePending
      title="General Settings"
      description="Company profile and defaults."
      tables={["settings"]}
    />
  );
}
