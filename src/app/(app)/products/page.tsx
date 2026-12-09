"use client";

import * as React from "react";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import { ProductForm } from "@/components/forms/product-form";
import { ProductView } from "@/components/forms/product-view";
import { productsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import type { Product } from "@/types";
import { formatCurrency } from "@/lib/utils";

const columns: Column<Product>[] = [
  { key: "name", header: "Product", cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
  { key: "sku", header: "SKU", cell: (r) => <span className="font-mono text-xs">{r.sku}</span>, sortValue: (r) => r.sku },
  { key: "category", header: "Category", cell: (r) => r.categoryName },
  { key: "brand", header: "Brand", cell: (r) => r.brandName },
  { key: "stock", header: "Stock", align: "right", cell: (r) => <span className="tabular-nums">{r.stock}</span>, sortValue: (r) => r.stock },
  { key: "price", header: "Price", align: "right", cell: (r) => <span className="font-medium tabular-nums">{formatCurrency(r.price)}</span>, sortValue: (r) => r.price },
  { key: "cost", header: "Cost", align: "right", cell: (r) => <span className="tabular-nums text-muted-foreground">{formatCurrency(r.cost)}</span> },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  const products = useCollection(productsStore);
  // Keying the mounted form by row id is what re-seeds the form's defaults, so
  // switching straight from one product to another needs no reset effect.
  const [editing, setEditing] = React.useState<Product | null>(null);
  const [viewing, setViewing] = React.useState<Product | null>(null);

  return (
    <>
      <DataTablePage
        title="All Products"
        description="Your catalog with prices, costs and stock levels."
        searchPlaceholder="Search product or SKU…"
        searchKeys={(r) => `${r.name} ${r.sku} ${r.categoryName} ${r.brandName}`}
        columns={columns}
        rows={products}
        collection={productsStore}
        action={<ProductForm />}
        onEdit={(row) => setEditing(row)}
        onView={(row) => setViewing(row)}
      />
      {editing && (
        <ProductForm
          key={editing.id}
          product={editing}
          open
          onOpenChange={(next) => {
            if (!next) setEditing(null);
          }}
        />
      )}
      {viewing && (
        <ProductView
          key={viewing.id}
          product={viewing}
          open
          onOpenChange={(next) => {
            if (!next) setViewing(null);
          }}
        />
      )}
    </>
  );
}
