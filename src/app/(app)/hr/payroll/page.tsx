import { ModulePending } from "@/components/shared/module-pending";

export default function Page() {
  return (
    <ModulePending
      title="Payroll"
      description="Pay runs and their lines."
      tables={["pay_runs", "pay_run_lines"]}
    />
  );
}
