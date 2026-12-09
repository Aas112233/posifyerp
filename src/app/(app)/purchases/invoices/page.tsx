"use client";

import { PurchaseInvoiceForm, ReceivePurchaseOrderForm } from "@/components/forms/purchases-forms";
import { purchaseInvoicesStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import type { PurchaseInvoice } from "@/types";
import { formatCurrency } from "@/lib/utils";

const columns: Column<PurchaseInvoice>[] = [
  { key: "invoiceNo", header: "Invoice", cell: (r) => <span className="font-mono text-xs font-medium">{r.invoiceNo}</span>, sortValue: (r) => r.invoiceNo },
  { key: "poNo", header: "Purchase order", cell: (r) => r.poNo ? <span className="font-mono text-xs text-muted-foreground">{r.poNo}</span> : <span className="text-muted-foreground">—</span>, sortValue: (r) => r.poNo ?? "" },
  { key: "supplier", header: "Supplier", cell: (r) => <span className="max-w-[220px] truncate">{r.supplierName}</span>, sortValue: (r) => r.supplierName },
  { key: "branch", header: "Branch", cell: (r) => r.branchName },
  { key: "lines", header: "Lines", align: "right", cell: (r) => r.lines },
  { key: "total", header: "Total", align: "right", cell: (r) => <span className="font-medium tabular-nums">{formatCurrency(r.total)}</span>, sortValue: (r) => r.total },
  { key: "paid", header: "Paid", align: "right", cell: (r) => <span className="tabular-nums text-muted-foreground">{formatCurrency(r.paid)}</span>, sortValue: (r) => r.paid },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
  { key: "at", header: "Date", align: "right", cell: (r) => r.at, sortValue: (r) => r.at },
];

export default function Page() {
  const invoices = useCollection(purchaseInvoicesStore);
  return (
    <DataTablePage
      title="Purchase Invoices"
      description="Supplier invoices, typed from scratch or received from a purchase order."
      searchPlaceholder="Search invoice, PO or supplier…"
      searchKeys={(r) => `${r.invoiceNo} ${r.poNo ?? ""} ${r.supplierName}`}
      columns={columns}
      rows={invoices}
      collection={purchaseInvoicesStore}
      action={
        <div className="flex items-center gap-2">
          <ReceivePurchaseOrderForm />
          <PurchaseInvoiceForm />
        </div>
      }
    />
  );
}
