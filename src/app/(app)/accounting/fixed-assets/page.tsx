"use client";

import { FixedAssetForm } from "@/components/forms/accounting-forms";
import { fixedAssetsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";

type Row = { id: string; name: string; category: string; purchaseDate: string; cost: number; depreciation: string; value: number };

const rows: Row[] = [
  { id: "fa-1", name: "Delivery van", category: "Vehicles", purchaseDate: "2025-03-10", cost: 32000, depreciation: "20% / year", value: 25600 },
  { id: "fa-2", name: "POS terminals ×3", category: "Equipment", purchaseDate: "2025-05-01", cost: 4500, depreciation: "25% / year", value: 3375 },
  { id: "fa-3", name: "Shop shelving", category: "Fixtures", purchaseDate: "2025-01-20", cost: 6200, depreciation: "15% / year", value: 5270 },
];

const columns: Column<Row>[] = [
  { key: "name", header: "Asset", cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
  { key: "category", header: "Category", cell: (r) => r.category },
  { key: "purchaseDate", header: "Purchased", cell: (r) => r.purchaseDate, sortValue: (r) => r.purchaseDate },
  { key: "cost", header: "Cost", align: "right", cell: (r) => <span className="tabular-nums">{r.cost.toLocaleString()}</span>, sortValue: (r) => r.cost },
  { key: "depreciation", header: "Depreciation", cell: (r) => r.depreciation },
  { key: "value", header: "Book value", align: "right", cell: (r) => <span className="font-medium tabular-nums">{r.value.toLocaleString()}</span>, sortValue: (r) => r.value },
];

export default function Page() {
  const assets = useCollection(fixedAssetsStore);
  return (
    <DataTablePage
      title="Fixed Assets"
      description="Long-lived assets and their depreciation."
      searchPlaceholder="Search asset…"
      searchKeys={(r) => `${r.name} ${r.category}`}
      columns={columns}
      rows={assets}
      collection={fixedAssetsStore}
      action={<FixedAssetForm />}
    />
  );
}
