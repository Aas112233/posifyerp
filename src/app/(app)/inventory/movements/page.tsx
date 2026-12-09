"use client";

import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { movementsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import type { StockMovement } from "@/types";
import { cn } from "@/lib/utils";

const columns: Column<StockMovement>[] = [
  { key: "at", header: "When", cell: (r) => new Date(r.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }), sortValue: (r) => r.at },
  { key: "type", header: "Type", cell: (r) => <span className="capitalize">{r.type.replace("_", " ")}</span>, sortValue: (r) => r.type },
  { key: "product", header: "Product", cell: (r) => <span className="max-w-[220px] truncate font-medium">{r.productName}</span> },
  { key: "qty", header: "Qty", align: "right", cell: (r) => <span className={cn("font-medium tabular-nums", r.quantity < 0 ? "text-red-600 dark:text-red-400" : "text-emerald-600 dark:text-emerald-400")}>{r.quantity > 0 ? `+${r.quantity}` : r.quantity}</span>, sortValue: (r) => r.quantity },
  { key: "branch", header: "Branch", cell: (r) => r.branchName },
  { key: "ref", header: "Reference", cell: (r) => <span className="font-mono text-xs">{r.reference}</span> },
  { key: "staff", header: "By", cell: (r) => r.staffName },
];

export default function Page() {
  const movements = useCollection(movementsStore);
  return (
    <DataTablePage
      title="Movements"
      description="A full audit trail of every stock change."
      searchPlaceholder="Search movement…"
      searchKeys={(r) => `${r.productName} ${r.reference} ${r.type}`}
      columns={columns}
      rows={movements}
    />
  );
}
