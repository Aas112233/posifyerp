"use client";

import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import { stockItems } from "@/lib/data/mock";
import type { StockItem } from "@/types";

const columns: Column<StockItem>[] = [
  { key: "name", header: "Product", cell: (r) => <span className="font-medium">{r.productName}</span>, sortValue: (r) => r.productName },
  { key: "sku", header: "SKU", cell: (r) => <span className="font-mono text-xs">{r.sku}</span>, sortValue: (r) => r.sku },
  { key: "branch", header: "Branch", cell: (r) => r.branchName },
  { key: "onHand", header: "On hand", align: "right", cell: (r) => <span className="font-medium tabular-nums">{r.onHand}</span>, sortValue: (r) => r.onHand },
  { key: "reserved", header: "Reserved", align: "right", cell: (r) => <span className="tabular-nums text-muted-foreground">{r.reserved}</span> },
  { key: "incoming", header: "Incoming", align: "right", cell: (r) => <span className="tabular-nums">{r.incoming}</span> },
  { key: "reorder", header: "Reorder at", align: "right", cell: (r) => <span className="tabular-nums text-muted-foreground">{r.reorderPoint}</span> },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  return (
    <DataTablePage
      title="Stock"
      description="On-hand quantities by branch, with incoming stock."
      searchPlaceholder="Search product or SKU…"
      searchKeys={(r) => `${r.productName} ${r.sku} ${r.branchName}`}
      columns={columns}
      rows={stockItems}
      primaryAction={{ label: "Adjust stock" }}
    />
  );
}
