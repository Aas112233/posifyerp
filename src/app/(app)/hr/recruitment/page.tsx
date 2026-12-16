import { ModulePending } from "@/components/shared/module-pending";

export default function Page() {
  return (
    <ModulePending
      title="Recruitment"
      description="Openings and candidates."
      tables={["job_openings"]}
    />
  );
}
