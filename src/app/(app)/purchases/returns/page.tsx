"use client";

import { PurchaseReturnForm } from "@/components/forms/purchases-forms";
import { purchaseReturnsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import type { PurchaseOrder } from "@/types";
import { formatCurrency } from "@/lib/utils";

const columns: Column<PurchaseOrder>[] = [
  { key: "orderNo", header: "Return", cell: (r) => <span className="font-mono text-xs font-medium">{r.orderNo}</span> },
  { key: "supplier", header: "Supplier", cell: (r) => r.supplierName },
  { key: "lines", header: "Lines", align: "right", cell: (r) => r.lines },
  { key: "total", header: "Value", align: "right", cell: (r) => <span className="font-medium tabular-nums text-red-600 dark:text-red-400">-{formatCurrency(r.total * 0.3)}</span> },
  { key: "at", header: "Date", align: "right", cell: (r) => r.at, sortValue: (r) => r.at },
];

export default function Page() {
  const returns = useCollection(purchaseReturnsStore);
  return (
    <DataTablePage
      title="Purchase Returns"
      description="Goods sent back to suppliers."
      searchPlaceholder="Search return…"
      searchKeys={(r) => `${r.orderNo} ${r.supplierName}`}
      columns={columns}
      rows={returns}
      collection={purchaseReturnsStore}
      action={<PurchaseReturnForm />}
    />
  );
}
