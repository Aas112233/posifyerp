"use client";

import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import { ReturnForm } from "@/components/forms/sales-forms";
import { returnsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import type { Sale } from "@/types";
import { formatCurrency } from "@/lib/utils";

const columns: Column<Sale>[] = [
  { key: "receiptNo", header: "Receipt", cell: (r) => <span className="font-mono text-xs">{r.receiptNo}</span>, sortValue: (r) => r.receiptNo },
  { key: "at", header: "Date", cell: (r) => new Date(r.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }), sortValue: (r) => r.at },
  { key: "customer", header: "Customer", cell: (r) => r.customerName },
  { key: "items", header: "Items", align: "right", cell: (r) => r.items },
  { key: "method", header: "Method", cell: (r) => r.method },
  { key: "total", header: "Refunded", align: "right", cell: (r) => <span className="font-medium tabular-nums text-red-600 dark:text-red-400">-{formatCurrency(r.total * 0.4)}</span> },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status === "completed" ? "part_returned" : r.status} /> },
];

export default function Page() {
  const returns = useCollection(returnsStore);
  return (
    <DataTablePage
      title="Returns"
      description="Sales returns and refunds across your branches."
      searchPlaceholder="Search return…"
      searchKeys={(r) => `${r.receiptNo} ${r.customerName}`}
      columns={columns}
      rows={returns}
      collection={returnsStore}
      action={<ReturnForm />}
    />
  );
}
