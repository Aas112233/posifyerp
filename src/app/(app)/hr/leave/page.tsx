"use client";

import { LeaveForm } from "@/components/forms/hr-forms";
import { leaveStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import type { LeaveRequest } from "@/types";

const columns: Column<LeaveRequest>[] = [
  { key: "name", header: "Employee", cell: (r) => <span className="font-medium">{r.staffName}</span>, sortValue: (r) => r.staffName },
  { key: "type", header: "Type", cell: (r) => r.type },
  { key: "from", header: "From", cell: (r) => r.from, sortValue: (r) => r.from },
  { key: "to", header: "To", cell: (r) => r.to },
  { key: "days", header: "Days", align: "right", cell: (r) => r.days, sortValue: (r) => r.days },
  { key: "reason", header: "Reason", cell: (r) => <span className="max-w-[200px] truncate text-muted-foreground">{r.reason}</span> },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  const leaves = useCollection(leaveStore);
  return (
    <DataTablePage
      title="Leave"
      description="Requests to be away from work."
      searchPlaceholder="Search request…"
      searchKeys={(r) => `${r.staffName} ${r.type}`}
      columns={columns}
      rows={leaves}
      collection={leaveStore}
      action={<LeaveForm />}
    />
  );
}
