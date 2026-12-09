"use client";

import { BankLineForm } from "@/components/forms/accounting-forms";
import { bankLinesStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";

type Row = { id: string; date: string; description: string; bank: number; book: number; status: string };

const rows: Row[] = [
  { id: "bk-1", date: "Dec 6", description: "Deposit #4471", bank: 8430.5, book: 8430.5, status: "approved" },
  { id: "bk-2", date: "Dec 5", description: "Card settlement", bank: 12480.25, book: 12480.25, status: "approved" },
  { id: "bk-3", date: "Dec 4", description: "Bank charge", bank: -25, book: 0, status: "pending" },
];

const columns: Column<Row>[] = [
  { key: "date", header: "Date", cell: (r) => r.date, sortValue: (r) => r.date },
  { key: "description", header: "Description", cell: (r) => <span className="font-medium">{r.description}</span> },
  { key: "bank", header: "Bank", align: "right", cell: (r) => <span className="tabular-nums">{r.bank.toLocaleString()}</span> },
  { key: "book", header: "Books", align: "right", cell: (r) => <span className="tabular-nums">{r.book ? r.book.toLocaleString() : "—"}</span> },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  const lines = useCollection(bankLinesStore);
  return (
    <DataTablePage
      title="Bank Reconciliation"
      description="Match bank statement lines against your books."
      searchPlaceholder="Search line…"
      searchKeys={(r) => r.description}
      columns={columns}
      rows={lines}
      collection={bankLinesStore}
      action={<BankLineForm />}
    />
  );
}
