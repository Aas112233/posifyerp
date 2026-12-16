import { ModulePending } from "@/components/shared/module-pending";

export default function Page() {
  return (
    <ModulePending
      title="Notifications"
      description="Alerts raised for this user."
      tables={["notifications"]}
    />
  );
}
