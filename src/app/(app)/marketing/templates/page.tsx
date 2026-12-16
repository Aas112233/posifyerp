import { ModulePending } from "@/components/shared/module-pending";

export default function Page() {
  return (
    <ModulePending
      title="Message Templates"
      description="Reusable message bodies."
      tables={["message_templates"]}
    />
  );
}
