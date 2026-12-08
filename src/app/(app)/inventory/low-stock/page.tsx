"use client";

import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import { stockItems } from "@/lib/data/mock";
import type { StockItem } from "@/types";

const columns: Column<StockItem>[] = [
  { key: "name", header: "Product", cell: (r) => <span className="font-medium">{r.productName}</span>, sortValue: (r) => r.productName },
  { key: "sku", header: "SKU", cell: (r) => <span className="font-mono text-xs">{r.sku}</span> },
  { key: "branch", header: "Branch", cell: (r) => r.branchName },
  { key: "onHand", header: "On hand", align: "right", cell: (r) => <span className="font-medium tabular-nums">{r.onHand}</span>, sortValue: (r) => r.onHand },
  { key: "incoming", header: "Coming", align: "right", cell: (r) => <span className="tabular-nums">{r.incoming}</span> },
  { key: "toOrder", header: "To order", align: "right", cell: (r) => <span className="tabular-nums">{Math.max(0, r.reorderPoint - r.onHand)}</span> },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  return (
    <DataTablePage
      title="Low Stock"
      description="Items at or below their reorder point."
      searchPlaceholder="Search product…"
      searchKeys={(r) => `${r.productName} ${r.sku}`}
      columns={columns}
      rows={stockItems.filter((s) => s.status !== "in_stock")}
      primaryAction={{ label: "Draft purchase orders" }}
    />
  );
}
