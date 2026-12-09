"use client";

import { CategoryForm } from "@/components/forms/catalog-forms";
import { categoriesStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";

import type { Category } from "@/types";

const columns: Column<Category>[] = [
  { key: "name", header: "Category", cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
  { key: "parent", header: "Parent", cell: (r) => categoriesStore.get().find((c) => c.id === r.parentId)?.name ?? "—" },
  { key: "count", header: "Products", align: "right", cell: (r) => r.productCount, sortValue: (r) => r.productCount },
];

export default function Page() {
  const rows = useCollection(categoriesStore);
  return (
    <DataTablePage
      title="Categories"
      description="Organize products into categories and subcategories."
      searchPlaceholder="Search category…"
      searchKeys={(r) => r.name}
      columns={columns}
      rows={rows}
      collection={categoriesStore}
      action={<CategoryForm />}
      editWithForm
    />
  );
}
