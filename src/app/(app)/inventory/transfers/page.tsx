"use client";

import { TransferForm } from "@/components/forms/inventory-forms";
import { transfersStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import type { StockTransfer } from "@/types";
import { cn } from "@/lib/utils";

const columns: Column<StockTransfer>[] = [
  { key: "ref", header: "Transfer", cell: (r) => <span className="font-mono text-xs font-medium">{r.reference}</span>, sortValue: (r) => r.reference },
  { key: "at", header: "Date", cell: (r) => new Date(r.at).toLocaleDateString("en-US", { month: "short", day: "numeric" }), sortValue: (r) => r.at },
  {
    key: "route",
    header: "Route",
    cell: (r) => (
      <span>
        {r.fromBranchName} <span className="text-muted-foreground">→</span> {r.toBranchName}
      </span>
    ),
  },
  {
    key: "items",
    header: "Items",
    align: "right",
    // The line table rides on the document; hover shows what moved.
    cell: (r) => (
      <span title={r.lines.map((l) => `${l.quantity} × ${l.productName}`).join("\n")}>
        {r.lines.length} line{r.lines.length === 1 ? "" : "s"} ·{" "}
        {r.lines.reduce((s, l) => s + l.quantity, 0)} units
      </span>
    ),
    sortValue: (r) => r.lines.length,
  },
  {
    key: "qty",
    header: "Units moved",
    align: "right",
    cell: (r) => (
      <span className={cn("tabular-nums", r.lines.some((l) => l.quantity <= 0) && "text-red-600 dark:text-red-400")}>
        {r.lines.reduce((s, l) => s + l.quantity, 0)}
      </span>
    ),
    sortValue: (r) => r.lines.reduce((s, l) => s + l.quantity, 0),
  },
  { key: "staff", header: "By", cell: (r) => r.staffName },
  { key: "notes", header: "Notes", cell: (r) => <span className="max-w-[220px] truncate text-muted-foreground">{r.notes || "—"}</span> },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  // Completed paper only: open requests live on the Transfer Requests screen.
  const rows = useCollection(transfersStore).filter((t) => !["requested", "declined"].includes(t.status));
  return (
    <DataTablePage
      title="Transfers"
      description="Stock moving between warehouses. One document per transfer; the Movements ledger carries its out/in lines."
      searchPlaceholder="Search transfer…"
      searchKeys={(r) => `${r.reference} ${r.fromBranchName} ${r.toBranchName} ${r.notes ?? ""}`}
      columns={columns}
      rows={rows}
      // No `collection` prop on purpose: a transfer is stock history. Deleting
      // the header without reversing its movements would desync the ledger —
      // corrections go through an adjustment or a return transfer.
      emptyMessage="No transfers yet."
      action={<TransferForm />}
    />
  );
}
