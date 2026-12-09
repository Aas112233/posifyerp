"use client";

import { OpeningStockForm } from "@/components/forms/inventory-forms";
import { openingStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";

import type { StockItem } from "@/types";

const columns: Column<StockItem>[] = [
  { key: "name", header: "Product", cell: (r) => <span className="font-medium">{r.productName}</span> },
  { key: "sku", header: "SKU", cell: (r) => <span className="font-mono text-xs">{r.sku}</span> },
  { key: "branch", header: "Branch", cell: (r) => r.branchName },
  { key: "onHand", header: "Opening qty", align: "right", cell: (r) => <span className="font-medium tabular-nums">{r.onHand}</span> },
];

export default function Page() {
  const rows = useCollection(openingStore);
  return (
    <DataTablePage
      title="Opening Stock"
      description="Starting quantities when you first began tracking inventory."
      searchPlaceholder="Search product…"
      searchKeys={(r) => `${r.productName} ${r.sku}`}
      columns={columns}
      rows={rows}
      collection={openingStore}
      action={<OpeningStockForm />}
    />
  );
}
