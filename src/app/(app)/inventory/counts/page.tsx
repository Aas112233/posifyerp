"use client";

import { StockCountForm } from "@/components/forms/inventory-forms";
import { countsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { cn } from "@/lib/utils";
import type { StockItem } from "@/types";

// A recorded count stores the book quantity next to the counted one, so the
// variance is the number that was actually posted as a correction — not the
// arithmetic of two columns from the same field. Rows counted before those
// fields existed fall back to the old reserved-based display.
const expectedOf = (r: StockItem) => r.expected ?? r.onHand + r.reserved;
const varianceOf = (r: StockItem) => r.variance ?? r.onHand - expectedOf(r);

const columns: Column<StockItem>[] = [
  { key: "name", header: "Product", cell: (r) => <span className="font-medium">{r.productName}</span>, sortValue: (r) => r.productName },
  { key: "sku", header: "SKU", cell: (r) => <span className="font-mono text-xs">{r.sku}</span>, sortValue: (r) => r.sku },
  { key: "branch", header: "Branch", cell: (r) => r.branchName },
  { key: "counted", header: "Counted", align: "right", cell: (r) => <span className="font-medium tabular-nums">{r.onHand}</span>, sortValue: (r) => r.onHand },
  { key: "expected", header: "Expected", align: "right", cell: (r) => <span className="tabular-nums text-muted-foreground">{expectedOf(r)}</span>, sortValue: (r) => expectedOf(r) },
  {
    key: "diff",
    header: "Difference",
    align: "right",
    cell: (r) => {
      const diff = varianceOf(r);
      return (
        <span className={cn("tabular-nums", diff > 0 && "text-emerald-600 dark:text-emerald-400", diff < 0 && "text-red-600 dark:text-red-400")}>
          {diff === 0 ? "0" : diff > 0 ? `+${diff}` : diff}
        </span>
      );
    },
    sortValue: (r) => varianceOf(r),
  },
  {
    key: "posted",
    header: "Correction",
    align: "right",
    cell: (r) =>
      r.variance === undefined ? (
        <span className="text-xs text-muted-foreground">—</span>
      ) : r.variance === 0 ? (
        <span className="text-xs text-muted-foreground">Matched</span>
      ) : (
        <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">Posted to stock</span>
      ),
  },
];

export default function Page() {
  const rows = useCollection(countsStore);
  return (
    <DataTablePage
      title="Stock Counts"
      description="Physical counts and their variances. A non-zero difference is posted to stock as a linked adjustment."
      searchPlaceholder="Search count…"
      searchKeys={(r) => `${r.productName} ${r.sku}`}
      columns={columns}
      rows={rows}
      collection={countsStore}
      action={<StockCountForm />}
    />
  );
}
