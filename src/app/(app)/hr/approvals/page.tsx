"use client";

import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import { leaveRequests, stockMovements } from "@/lib/data/mock";

type Row = { id: string; kind: string; who: string; what: string; status: string };

const rows: Row[] = [
  ...leaveRequests.map((l) => ({ id: `lv-${l.id}`, kind: "Leave request", who: l.staffName, what: `${l.type} · ${l.days} days`, status: l.status })),
  ...stockMovements.filter((m) => m.type === "adjustment").map((m) => ({ id: `ad-${m.id}`, kind: "Stock adjustment", who: m.staffName, what: m.productName, status: "pending" })),
];

const columns: Column<Row>[] = [
  { key: "kind", header: "Kind", cell: (r) => <span className="font-medium">{r.kind}</span>, sortValue: (r) => r.kind },
  { key: "who", header: "From", cell: (r) => r.who },
  { key: "what", header: "What", cell: (r) => <span className="max-w-[260px] truncate">{r.what}</span> },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  return (
    <DataTablePage
      title="Approvals"
      description="Leave, adjustments and other requests waiting for you."
      searchPlaceholder="Search approval…"
      searchKeys={(r) => `${r.kind} ${r.who} ${r.what}`}
      columns={columns}
      rows={rows}
    />
  );
}
