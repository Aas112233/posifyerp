"use client";

import { BrandForm } from "@/components/forms/catalog-forms";
import { brandsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";

import type { Brand } from "@/types";

const columns: Column<Brand>[] = [
  { key: "name", header: "Brand", cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
  { key: "count", header: "Products", align: "right", cell: (r) => r.productCount, sortValue: (r) => r.productCount },
];

export default function Page() {
  const rows = useCollection(brandsStore);
  return (
    <DataTablePage
      title="Brands"
      description="Manufacturer and supplier brand names."
      searchPlaceholder="Search brand…"
      searchKeys={(r) => r.name}
      columns={columns}
      rows={rows}
      collection={brandsStore}
      action={<BrandForm />}
      editWithForm
    />
  );
}
