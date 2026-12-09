"use client";

import { RecipeForm } from "@/components/forms/production-forms";
import { recipesStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import { formatCurrency } from "@/lib/utils";
import type { RecipeRow } from "@/types";

const columns: Column<RecipeRow>[] = [
  { key: "product", header: "Product", cell: (r) => <span className="max-w-[220px] truncate font-medium">{r.productName}</span>, sortValue: (r) => r.productName },
  { key: "sku", header: "SKU", cell: (r) => <span className="font-mono text-xs">{r.sku}</span> },
  { key: "yield", header: "Yield / batch", align: "right", cell: (r) => <span className="tabular-nums">{r.yieldQuantity} <span className="text-xs text-muted-foreground">{r.unitName}</span></span>, sortValue: (r) => r.yieldQuantity },
  { key: "components", header: "Raw materials", cell: (r) => <span className="text-muted-foreground">{r.components.map((c) => `${c.productName} ${c.quantity} ${c.unitName}`).join(" · ")}</span> },
  { key: "cost", header: "Cost / unit", align: "right", cell: (r) => <span className="font-medium tabular-nums">{formatCurrency(r.cost)}</span>, sortValue: (r) => r.cost },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  const rows = useCollection(recipesStore);
  return (
    <DataTablePage
      title="Recipes"
      description="Bills of materials: what one batch consumes and what it yields."
      searchPlaceholder="Search recipe…"
      searchKeys={(r) => `${r.productName} ${r.sku} ${r.components.map((c) => c.productName).join(" ")}`}
      columns={columns}
      rows={rows}
      collection={recipesStore}
      action={<RecipeForm />}
      editWithForm
      rowLabel={(r) => r.productName}
    />
  );
}