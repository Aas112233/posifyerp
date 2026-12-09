"use client";

import { AdjustmentForm } from "@/components/forms/inventory-forms";
import { adjustmentsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";

import type { StockMovement } from "@/types";

const columns: Column<StockMovement>[] = [
  { key: "ref", header: "Reference", cell: (r) => <span className="font-mono text-xs font-medium">{r.reference}</span>, sortValue: (r) => r.reference },
  { key: "at", header: "Date", cell: (r) => new Date(r.at).toLocaleDateString("en-US", { month: "short", day: "numeric" }), sortValue: (r) => r.at },
  { key: "product", header: "Product", cell: (r) => <span className="max-w-[220px] truncate">{r.productName}</span> },
  { key: "qty", header: "Qty", align: "right", cell: (r) => <span className="tabular-nums">{Math.abs(r.quantity)}</span> },
  { key: "branch", header: "Branch", cell: (r) => r.branchName },
  { key: "staff", header: "Requested by", cell: (r) => r.staffName },
  { key: "status", header: "Status", align: "right", cell: () => <StatusBadge status="pending" /> },
];

export default function Page() {
  const rows = useCollection(adjustmentsStore);
  return (
    <DataTablePage
      title="Adjustments"
      description="Stock corrections waiting for approval or already recorded."
      searchPlaceholder="Search adjustment…"
      searchKeys={(r) => `${r.reference} ${r.productName}`}
      columns={columns}
      rows={rows}
      collection={adjustmentsStore}
      action={<AdjustmentForm />}
    />
  );
}
