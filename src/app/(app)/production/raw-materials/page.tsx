"use client";

import * as React from "react";
import { RawMaterialForm, ReceiveRawMaterialForm } from "@/components/forms/raw-material-forms";
import { productsStore, stockStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import { formatCurrency } from "@/lib/utils";

type Row = {
  id: string;
  name: string;
  sku: string;
  unitName: string;
  categoryId: string;
  categoryName: string;
  brandId: string;
  brandName: string;
  cost: number;
  reorderPoint: number;
  onHand: number;
  status: string;
};

const columns: Column<Row>[] = [
  { key: "name", header: "Material", cell: (r) => <span className="max-w-[220px] truncate font-medium">{r.name}</span>, sortValue: (r) => r.name },
  { key: "sku", header: "SKU", cell: (r) => <span className="font-mono text-xs">{r.sku}</span> },
  { key: "unit", header: "Unit", cell: (r) => r.unitName },
  { key: "onHand", header: "On hand", align: "right", cell: (r) => <span className="tabular-nums">{r.onHand}</span>, sortValue: (r) => r.onHand },
  { key: "reorder", header: "Reorder point", align: "right", cell: (r) => <span className="tabular-nums text-muted-foreground">{r.reorderPoint}</span>, sortValue: (r) => r.reorderPoint },
  { key: "cost", header: "Cost / unit", align: "right", cell: (r) => <span className="font-medium tabular-nums">{formatCurrency(r.cost)}</span>, sortValue: (r) => r.cost },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  const products = useCollection(productsStore);
  const stock = useCollection(stockStore);
  const [editing, setEditing] = React.useState<Row | null>(null);

  const rows: Row[] = products
    .filter((p) => p.rawMaterial)
    .map((p) => {
      const onHand =
        Math.round(
          stock.filter((s) => s.productId === p.id).reduce((sum, s) => sum + s.onHand, 0) * 1000,
        ) / 1000;
      return {
        id: p.id,
        name: p.name,
        sku: p.sku,
        unitName: p.unitName,
        categoryId: p.categoryId,
        categoryName: p.categoryName,
        brandId: p.brandId,
        brandName: p.brandName,
        cost: p.cost,
        reorderPoint: p.reorderPoint,
        onHand,
        status: onHand <= 0 ? "out" : onHand <= p.reorderPoint ? "low" : "in_stock",
      };
    });

  return (
    <>
      <DataTablePage
        title="Raw Materials"
        description="What your recipes consume. Stock comes in through purchase invoices."
        searchPlaceholder="Search material…"
        searchKeys={(r) => `${r.name} ${r.sku} ${r.categoryName} ${r.brandName}`}
        columns={columns}
        rows={rows}
        onEdit={(row) => setEditing(row)}
        rowLabel={(r) => r.name}
        action={
          <div className="flex gap-2">
            <ReceiveRawMaterialForm />
            <RawMaterialForm />
          </div>
        }
      />
      {editing && (
        <RawMaterialForm
          key={editing.id}
          record={editing}
          open
          onOpenChange={(next) => {
            if (!next) setEditing(null);
          }}
        />
      )}
    </>
  );
}
