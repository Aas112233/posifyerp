"use client";

import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import { QuotationForm } from "@/components/forms/sales-forms";
import { quotationsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import type { Sale } from "@/types";
import { formatCurrency } from "@/lib/utils";

const columns: Column<Sale>[] = [
  { key: "receiptNo", header: "Receipt", cell: (r) => <span className="font-mono text-xs">{r.receiptNo}</span>, sortValue: (r) => r.receiptNo },
  { key: "at", header: "Date", cell: (r) => new Date(r.at).toLocaleDateString("en-US", { month: "short", day: "numeric" }), sortValue: (r) => r.at },
  { key: "customer", header: "Customer", cell: (r) => r.customerName },
  { key: "branch", header: "Branch", cell: (r) => r.branchName },
  { key: "total", header: "Total", align: "right", cell: (r) => <span className="font-medium tabular-nums">{formatCurrency(r.total)}</span>, sortValue: (r) => r.total },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  const quotations = useCollection(quotationsStore);
  return (
    <DataTablePage
      title="Quotations"
      description="Draft quotes you can convert into sales."
      searchPlaceholder="Search quotation…"
      searchKeys={(r) => `${r.receiptNo} ${r.customerName}`}
      columns={columns}
      rows={quotations}
      collection={quotationsStore}
      action={<QuotationForm />}
    />
  );
}
