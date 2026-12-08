"use client";

import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";

type Row = { id: string; at: string; actor: string; action: string; target: string; status: string };

const rows: Row[] = [
  { id: "a-1", at: "07:06 AM · Dec 8", actor: "Demo Cashier", action: "Completed a sale", target: "SAL-000205", status: "recorded" },
  { id: "a-2", at: "07:02 AM · Dec 8", actor: "Demo Owner", action: "Completed a sale", target: "SAL-000204", status: "recorded" },
  { id: "a-3", at: "06:50 AM · Dec 8", actor: "Demo Owner", action: "Adjusted stock", target: "ADJ-2003", status: "pending" },
  { id: "a-4", at: "Yesterday", actor: "Demo Manager", action: "Approved drawer count", target: "Register 1 · Main Branch", status: "approved" },
  { id: "a-5", at: "Yesterday", actor: "Demo Owner", action: "Invited a staff member", target: "Yonas Bekele", status: "recorded" },
];

const columns: Column<Row>[] = [
  { key: "at", header: "When", cell: (r) => <span className="text-muted-foreground">{r.at}</span>, sortValue: (r) => r.at },
  { key: "actor", header: "Who", cell: (r) => <span className="font-medium">{r.actor}</span>, sortValue: (r) => r.actor },
  { key: "action", header: "What", cell: (r) => r.action },
  { key: "target", header: "Target", cell: (r) => <span className="font-mono text-xs">{r.target}</span> },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  return (
    <DataTablePage
      title="Activity Log"
      description="Who did what across your store."
      searchPlaceholder="Search activity…"
      searchKeys={(r) => `${r.actor} ${r.action} ${r.target}`}
      columns={columns}
      rows={rows}
    />
  );
}
