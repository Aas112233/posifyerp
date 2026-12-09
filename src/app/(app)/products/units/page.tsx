"use client";

import { UnitForm } from "@/components/forms/catalog-forms";
import { unitsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";

import type { Unit } from "@/types";

const columns: Column<Unit>[] = [
  {
    key: "name",
    header: "Unit",
    cell: (r) => (
      <span className="flex items-center gap-2">
        <span className="font-medium">{r.name}</span>
        {r.isBase && (
          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary">base · ×1</span>
        )}
      </span>
    ),
    // Bases first: they are the yardsticks every other unit is carved from.
    sortValue: (r) => `${r.isBase ? "0" : "1"}-${r.name}`,
  },
  { key: "abbr", header: "Abbreviation · unit code", cell: (r) => <span className="font-mono text-xs">{r.abbreviation}</span> },
  {
    key: "fraction",
    header: "Fixed fraction",
    align: "right",
    // "varies" says the master has no fixed size, so product rows won't be
    // autowritten — the shop still types the fraction per product.
    cell: (r) =>
      r.isBase ? (
        <span className="tabular-nums">×1</span>
      ) : r.fraction && r.fraction > 0 ? (
        <span className="tabular-nums">×{r.fraction}</span>
      ) : (
        <span className="text-xs text-muted-foreground">varies</span>
      ),
    sortValue: (r) => r.fraction ?? 0,
  },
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
