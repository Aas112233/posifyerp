import { ModulePending } from "@/components/shared/module-pending";

export default function Page() {
  return (
    <ModulePending
      title="Follow-ups"
      description="Calls and reminders against customers."
      tables={["customer_follow_ups"]}
    />
  );
}
