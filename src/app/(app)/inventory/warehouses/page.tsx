"use client";

import { WarehouseForm } from "@/components/forms/inventory-forms";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { branchesStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import type { Branch } from "@/types";

// The app's location entity is named Branch in the data model (branchId on
// stock, sales and registers); the screen is labelled Warehouses.
const columns: Column<Branch>[] = [
  {
    key: "name",
    header: "Warehouse",
    cell: (r) => (
      <span className="font-medium">
        {r.name}
        {r.isDefault && (
          <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">
            Default
          </span>
        )}
      </span>
    ),
    sortValue: (r) => r.name,
  },
  { key: "city", header: "City", cell: (r) => r.city },
];

export default function Page() {
  const rows = useCollection(branchesStore);
  return (
    <DataTablePage
      title="Warehouses"
      description="Locations that hold stock and run registers."
      searchPlaceholder="Search warehouse…"
      searchKeys={(r) => `${r.name} ${r.city}`}
      columns={columns}
      rows={rows}
      collection={branchesStore}
      action={<WarehouseForm />}
      editWithForm
    />
  );
}
