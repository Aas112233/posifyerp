"use client";

import { SupplierBillForm } from "@/components/forms/purchases-forms";
import { supplierBillsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import type { SupplierBill } from "@/types";
import { formatCurrency } from "@/lib/utils";

const columns: Column<SupplierBill>[] = [
  { key: "billNo", header: "Bill", cell: (r) => <span className="font-mono text-xs font-medium">{r.billNo}</span>, sortValue: (r) => r.billNo },
  { key: "supplier", header: "Supplier", cell: (r) => r.supplierName, sortValue: (r) => r.supplierName },
  { key: "at", header: "Date", cell: (r) => r.at, sortValue: (r) => r.at },
  { key: "dueAt", header: "Due", cell: (r) => <span className={r.status === "overdue" ? "text-red-600 dark:text-red-400" : ""}>{r.dueAt}</span>, sortValue: (r) => r.dueAt },
  { key: "total", header: "Total", align: "right", cell: (r) => <span className="font-medium tabular-nums">{formatCurrency(r.total)}</span>, sortValue: (r) => r.total },
  { key: "paid", header: "Paid", align: "right", cell: (r) => <span className="tabular-nums text-muted-foreground">{formatCurrency(r.paid)}</span> },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  const bills = useCollection(supplierBillsStore);
  return (
    <DataTablePage
      title="Supplier Bills"
      description="Bills from suppliers and what you owe."
      searchPlaceholder="Search bill…"
      searchKeys={(r) => `${r.billNo} ${r.supplierName}`}
      columns={columns}
      rows={bills}
      collection={supplierBillsStore}
      action={<SupplierBillForm />}
    />
  );
}
