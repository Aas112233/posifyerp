"use client";

import { UnitForm } from "@/components/forms/catalog-forms";
import { unitsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";

import type { Unit } from "@/types";

const columns: Column<Unit>[] = [
  { key: "name", header: "Unit", cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
  { key: "abbr", header: "Abbreviation", cell: (r) => <span className="font-mono text-xs">{r.abbreviation}</span> },
];

export default function Page() {
  const rows = useCollection(unitsStore);
  return (
    <DataTablePage
      title="Units"
      description="Units of measure used for selling and stocking."
      searchPlaceholder="Search unit…"
      searchKeys={(r) => `${r.name} ${r.abbreviation}`}
      columns={columns}
      rows={rows}
      collection={unitsStore}
      action={<UnitForm />}
      editWithForm
    />
  );
}
