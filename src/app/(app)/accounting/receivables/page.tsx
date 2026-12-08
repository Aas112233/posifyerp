"use client";

import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import { customers } from "@/lib/data/mock";
import type { Customer } from "@/types";
import { formatCurrency } from "@/lib/utils";

const buckets = ["Not due yet", "1–30 days late", "31–60 days late", "Over 90 days"];

const columns: Column<Customer>[] = [
  { key: "name", header: "Customer", cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
  { key: "phone", header: "Phone", cell: (r) => <span className="font-mono text-xs">{r.phone}</span> },
  { key: "due", header: "Balance", align: "right", cell: (r) => <span className="font-medium tabular-nums">{formatCurrency(r.due)}</span>, sortValue: (r) => r.due },
  { key: "bucket", header: "Aging", align: "right", cell: (r) => buckets[(r.visits ?? 0) % buckets.length] },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.due > 0 ? "overdue" : "paid"} /> },
];

export default function Page() {
  return (
    <DataTablePage
      title="Receivables"
      description="Customer dues by how late they are."
      searchPlaceholder="Search customer…"
      searchKeys={(r) => `${r.name} ${r.phone}`}
      columns={columns}
      rows={customers.filter((c) => c.due > 0)}
    />
  );
}
