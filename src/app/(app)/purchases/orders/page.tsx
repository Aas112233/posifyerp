"use client";

import { PurchaseOrderForm } from "@/components/forms/purchases-forms";
import { purchaseOrdersStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import type { PurchaseOrder } from "@/types";
import { formatCurrency } from "@/lib/utils";

const columns: Column<PurchaseOrder>[] = [
  { key: "orderNo", header: "Order", cell: (r) => <span className="font-mono text-xs font-medium">{r.orderNo}</span>, sortValue: (r) => r.orderNo },
  { key: "supplier", header: "Supplier", cell: (r) => <span className="max-w-[220px] truncate">{r.supplierName}</span>, sortValue: (r) => r.supplierName },
  { key: "branch", header: "Branch", cell: (r) => r.branchName },
  { key: "at", header: "Ordered", cell: (r) => r.at, sortValue: (r) => r.at },
  { key: "expectedAt", header: "Expected", cell: (r) => r.expectedAt, sortValue: (r) => r.expectedAt },
  { key: "lines", header: "Lines", align: "right", cell: (r) => r.lines },
  { key: "total", header: "Total", align: "right", cell: (r) => <span className="font-medium tabular-nums">{formatCurrency(r.total)}</span>, sortValue: (r) => r.total },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  const purchaseOrders = useCollection(purchaseOrdersStore);
  return (
    <DataTablePage
      title="Purchase Orders"
      description="What you have ordered, sent and received."
      searchPlaceholder="Search order or supplier…"
      searchKeys={(r) => `${r.orderNo} ${r.supplierName}`}
      columns={columns}
      rows={purchaseOrders}
      collection={purchaseOrdersStore}
      action={<PurchaseOrderForm />}
    />
  );
}
