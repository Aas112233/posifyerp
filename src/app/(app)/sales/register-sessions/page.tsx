import { ModulePending } from "@/components/shared/module-pending";

export default function Page() {
  return (
    <ModulePending
      title="Register Sessions"
      description="Shift history per register."
      tables={["shifts", "registers"]}
    />
  );
}
