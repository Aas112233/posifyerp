"use client";

import { CustomerReceiptForm } from "@/components/forms/accounting-forms";
import { customerReceiptsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";

type Row = { id: string; ref: string; date: string; customer: string; method: string; amount: number; status: string };

const rows: Row[] = [
  { id: "r-1", ref: "RCP-0031", date: "Dec 8", customer: "Amara Alemu", method: "Cash", amount: 200, status: "paid" },
  { id: "r-2", ref: "RCP-0030", date: "Dec 7", customer: "Bekele Haile", method: "Bank transfer", amount: 6354, status: "paid" },
  { id: "r-3", ref: "RCP-0029", date: "Dec 6", customer: "Chaltu Kebede", method: "Mobile Money", amount: 480.5, status: "paid" },
  { id: "r-4", ref: "RCP-0028", date: "Dec 6", customer: "Desta Gebre", method: "Cash", amount: 1200, status: "pending" },
];

const columns: Column<Row>[] = [
  { key: "ref", header: "Receipt", cell: (r) => <span className="font-mono text-xs font-medium">{r.ref}</span>, sortValue: (r) => r.ref },
  { key: "date", header: "Date", cell: (r) => r.date, sortValue: (r) => r.date },
  { key: "customer", header: "Customer", cell: (r) => <span className="font-medium">{r.customer}</span>, sortValue: (r) => r.customer },
  { key: "method", header: "Method", cell: (r) => r.method },
  { key: "amount", header: "Amount", align: "right", cell: (r) => <span className="font-medium tabular-nums">{r.amount.toLocaleString()}</span>, sortValue: (r) => r.amount },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  const receipts = useCollection(customerReceiptsStore);
  return (
    <DataTablePage
      title="Customer Receipts"
      description="Payments received against customer dues."
      searchPlaceholder="Search receipt…"
      searchKeys={(r) => `${r.ref} ${r.customer}`}
      columns={columns}
      rows={receipts}
      collection={customerReceiptsStore}
      action={<CustomerReceiptForm />}
    />
  );
}
