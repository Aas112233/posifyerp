"use client";

import { StockCountForm } from "@/components/forms/inventory-forms";
import { countsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";

import type { StockItem } from "@/types";

const columns: Column<StockItem>[] = [
  { key: "name", header: "Product", cell: (r) => <span className="font-medium">{r.productName}</span> },
  { key: "sku", header: "SKU", cell: (r) => <span className="font-mono text-xs">{r.sku}</span> },
  { key: "branch", header: "Branch", cell: (r) => r.branchName },
  { key: "counted", header: "Counted", align: "right", cell: (r) => <span className="font-medium tabular-nums">{r.onHand}</span> },
  { key: "expected", header: "Expected", align: "right", cell: (r) => <span className="tabular-nums text-muted-foreground">{r.onHand + r.reserved}</span> },
  { key: "diff", header: "Difference", align: "right", cell: (r) => <span className="tabular-nums">{r.onHand - (r.onHand + r.reserved)}</span> },
];

export default function Page() {
  const rows = useCollection(countsStore);
  return (
    <DataTablePage
      title="Stock Counts"
      description="Physical counts and their variances."
      searchPlaceholder="Search count…"
      searchKeys={(r) => `${r.productName} ${r.sku}`}
      columns={columns}
      rows={rows}
      collection={countsStore}
      action={<StockCountForm />}
    />
  );
}
