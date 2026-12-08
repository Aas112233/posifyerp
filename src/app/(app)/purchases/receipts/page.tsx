"use client";

import { GoodsReceiptForm } from "@/components/forms/purchases-forms";
import { goodsReceiptsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import type { PurchaseOrder } from "@/types";
import { formatCurrency } from "@/lib/utils";

const columns: Column<PurchaseOrder>[] = [
  { key: "orderNo", header: "Receipt", cell: (r) => <span className="font-mono text-xs font-medium">{r.orderNo}</span> },
  { key: "supplier", header: "Supplier", cell: (r) => r.supplierName },
  { key: "branch", header: "Received at", cell: (r) => r.branchName },
  { key: "lines", header: "Lines", align: "right", cell: (r) => r.lines },
  { key: "total", header: "Value", align: "right", cell: (r) => <span className="font-medium tabular-nums">{formatCurrency(r.total)}</span> },
  { key: "at", header: "Date", align: "right", cell: (r) => r.at },
];

export default function Page() {
  const received = useCollection(goodsReceiptsStore);
  return (
    <DataTablePage
      title="Goods Received"
      description="Deliveries recorded against purchase orders."
      searchPlaceholder="Search receipt…"
      searchKeys={(r) => `${r.orderNo} ${r.supplierName}`}
      columns={columns}
      rows={received}
      action={<GoodsReceiptForm />}
    />
  );
}
