import { ModulePending } from "@/components/shared/module-pending";

export default function Page() {
  return (
    <ModulePending
      title="Roles"
      description="Roles and the grants they hold."
      tables={["roles", "role_permissions", "permissions"]}
    />
  );
}
