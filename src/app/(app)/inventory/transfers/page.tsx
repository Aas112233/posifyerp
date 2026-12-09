"use client";

import { TransferForm } from "@/components/forms/inventory-forms";
import { transfersStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";

import type { StockMovement } from "@/types";
import { cn } from "@/lib/utils";

const columns: Column<StockMovement>[] = [
  { key: "ref", header: "Transfer", cell: (r) => <span className="font-mono text-xs font-medium">{r.reference}</span>, sortValue: (r) => r.reference },
  { key: "at", header: "Date", cell: (r) => new Date(r.at).toLocaleDateString("en-US", { month: "short", day: "numeric" }), sortValue: (r) => r.at },
  { key: "product", header: "Product", cell: (r) => <span className="max-w-[220px] truncate">{r.productName}</span> },
  { key: "qty", header: "Qty", align: "right", cell: (r) => <span className={cn("tabular-nums", r.quantity > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400")}>{Math.abs(r.quantity)}</span> },
  { key: "branch", header: "Branch", cell: (r) => r.branchName },
  { key: "status", header: "Status", align: "right", cell: () => <StatusBadge status="sent" /> },
];

export default function Page() {
  const rows = useCollection(transfersStore);
  return (
    <DataTablePage
      title="Transfers"
      description="Stock moving between branches."
      searchPlaceholder="Search transfer…"
      searchKeys={(r) => `${r.reference} ${r.productName}`}
      columns={columns}
      rows={rows}
      collection={transfersStore}
      action={<TransferForm />}
    />
  );
}
