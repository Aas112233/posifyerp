"use client";

import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import { suppliers } from "@/lib/data/mock";
import type { Supplier } from "@/types";
import { formatCurrency } from "@/lib/utils";

const columns: Column<Supplier>[] = [
  { key: "name", header: "Supplier", cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
  { key: "balance", header: "Balance", align: "right", cell: (r) => <span className="font-medium tabular-nums">{formatCurrency(r.balance)}</span>, sortValue: (r) => r.balance },
  { key: "overdue", header: "Past due", align: "right", cell: (r) => <span className={r.overdueBalance > 0 ? "font-medium tabular-nums text-red-600 dark:text-red-400" : "tabular-nums text-muted-foreground"}>{formatCurrency(r.overdueBalance)}</span>, sortValue: (r) => r.overdueBalance },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.overdueBalance > 0 ? "overdue" : "open"} /> },
];

export default function Page() {
  return (
    <DataTablePage
      title="Payables"
      description="What you owe suppliers, past due first."
      searchPlaceholder="Search supplier…"
      searchKeys={(r) => r.name}
      columns={columns}
      rows={suppliers.filter((s) => s.balance > 0)}
    />
  );
}
