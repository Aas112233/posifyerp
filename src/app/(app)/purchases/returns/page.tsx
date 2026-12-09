"use client";

import { PurchaseReturnForm } from "@/components/forms/purchases-forms";
import { purchaseReturnsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import type { PurchaseOrder } from "@/types";
import { formatCurrency } from "@/lib/utils";

const columns: Column<PurchaseOrder>[] = [
  { key: "orderNo", header: "Return", cell: (r) => <span className="font-mono text-xs font-medium">{r.orderNo}</span>, sortValue: (r) => r.orderNo },
  {
    key: "mode",
    header: "Against",
    cell: (r) =>
      r.returnMode === "wildcard" ? (
        <span className="text-xs">
          Wildcard · {r.periodFrom ?? "?"} → {r.periodTo ?? "?"}
        </span>
      ) : r.invoiceNo ? (
        <span className="font-mono text-xs text-muted-foreground">{r.invoiceNo}</span>
      ) : (
        <span className="text-xs text-muted-foreground">—</span>
      ),
    sortValue: (r) => r.invoiceNo ?? "wildcard",
  },
  { key: "supplier", header: "Supplier", cell: (r) => r.supplierName },
  { key: "branch", header: "Returned from", cell: (r) => r.branchName || "—" },
  {
    key: "lines",
    header: "Items",
    align: "right",
    // The items physically left stock; older rows only kept a line count.
    cell: (r) =>
      r.returnedItems?.length ? (
        <span title={r.returnedItems.map((l) => `${l.quantity} × ${l.productName}`).join("\n")}>
          {r.returnedItems.reduce((s, l) => s + l.quantity, 0)}
        </span>
      ) : (
        r.lines
      ),
  },
  { key: "total", header: "Value", align: "right", cell: (r) => <span className="font-medium tabular-nums text-red-600 dark:text-red-400">-{formatCurrency(r.total)}</span>, sortValue: (r) => r.total },
  { key: "creditTo", header: "Saved to", cell: (r) => r.creditTo ?? "—" },
  { key: "reason", header: "Reason", cell: (r) => <span className="max-w-[220px] truncate text-muted-foreground">{r.returnReason ?? "—"}</span> },
  { key: "at", header: "Date", align: "right", cell: (r) => r.at, sortValue: (r) => r.at },
];

export default function Page() {
  const returns = useCollection(purchaseReturnsStore);
  return (
    <DataTablePage
      title="Purchase Returns"
      description="Goods sent back to suppliers. Every return subtracts branch stock and records where the value went."
      searchPlaceholder="Search return…"
      searchKeys={(r) => `${r.orderNo} ${r.supplierName}`}
      columns={columns}
      rows={returns}
      // A purchase return is a stock movement plus a money destination: not a
      // row anyone should erase from a table. No `collection` prop.
      emptyMessage="No purchase returns recorded yet."
      action={<PurchaseReturnForm />}
    />
  );
}
