"use client";

import { StaffInviteForm } from "@/components/forms/hr-forms";
import { staffStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import type { StaffMember } from "@/types";

const columns: Column<StaffMember>[] = [
  { key: "name", header: "Employee", cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
  { key: "email", header: "Email", cell: (r) => <span className="max-w-[220px] truncate text-muted-foreground">{r.email}</span> },
  { key: "role", header: "Role", cell: (r) => r.role },
  { key: "branch", header: "Branch", cell: (r) => (r.branchId === "br-1" ? "Main Branch" : "Mall") },
  { key: "createdAt", header: "Joined", cell: (r) => r.createdAt, sortValue: (r) => r.createdAt },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  const staff = useCollection(staffStore);
  return (
    <DataTablePage
      title="Employees"
      description="Everyone on the team, their roles and branches."
      searchPlaceholder="Search employee…"
      searchKeys={(r) => `${r.name} ${r.email} ${r.role}`}
      columns={columns}
      rows={staff}
      collection={staffStore}
      action={<StaffInviteForm trigger="Add employee" />}
    />
  );
}
