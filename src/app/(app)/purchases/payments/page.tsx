"use client";

import { SupplierPaymentForm } from "@/components/forms/purchases-forms";
import { supplierPaymentsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import type { SupplierPaymentRow } from "@/types";
import { formatCurrency } from "@/lib/utils";

const columns: Column<SupplierPaymentRow>[] = [
  { key: "billNo", header: "Payment", cell: (r) => <span className="font-mono text-xs font-medium">{r.billNo}</span> },
  { key: "supplier", header: "Supplier", cell: (r) => r.supplierName },
  { key: "amount", header: "Amount", align: "right", cell: (r) => <span className="font-medium tabular-nums">{formatCurrency(r.amount)}</span>, sortValue: (r) => r.amount },
  { key: "method", header: "Method", cell: (r) => <span className="capitalize">{r.method}</span> },
  { key: "paidAt", header: "Date", align: "right", cell: (r) => r.paidAt, sortValue: (r) => r.paidAt },
];

export default function Page() {
  const payments = useCollection(supplierPaymentsStore);
  return (
    <DataTablePage
      title="Supplier Payments"
      description="Payments made against supplier bills."
      searchPlaceholder="Search payment…"
      searchKeys={(r) => `${r.billNo} ${r.supplierName}`}
      columns={columns}
      rows={payments}
      collection={supplierPaymentsStore}
      action={<SupplierPaymentForm />}
    />
  );
}
