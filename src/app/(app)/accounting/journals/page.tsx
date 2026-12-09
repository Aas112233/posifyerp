"use client";

import { JournalEntryForm } from "@/components/forms/accounting-forms";
import { journalEntriesStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";

type Row = { id: string; date: string; entry: string; debit: string; credit: string; amount: number; status: string };

const rows: Row[] = [
  { id: "j-1", date: "Dec 8", entry: "Daily sales posting", debit: "1000 · Cash drawer", credit: "4000 · Sales revenue", amount: 918.36, status: "recorded" },
  { id: "j-2", date: "Dec 8", entry: "Cost of goods sold", debit: "5000 · Cost of sales", credit: "1200 · Inventory", amount: 2458.69, status: "recorded" },
  { id: "j-3", date: "Dec 7", entry: "Utility payment", debit: "6100 · Utilities", credit: "1001 · Bank account", amount: 180.4, status: "recorded" },
  { id: "j-4", date: "Dec 7", entry: "Supplier bill received", debit: "2100 · Accounts payable", credit: "1200 · Inventory", amount: 600000, status: "pending" },
];

const columns: Column<Row>[] = [
  { key: "date", header: "Date", cell: (r) => r.date, sortValue: (r) => r.date },
  { key: "entry", header: "Entry", cell: (r) => <span className="font-medium">{r.entry}</span> },
  { key: "debit", header: "Debit", cell: (r) => <span className="font-mono text-xs">{r.debit}</span> },
  { key: "credit", header: "Credit", cell: (r) => <span className="font-mono text-xs">{r.credit}</span> },
  { key: "amount", header: "Amount", align: "right", cell: (r) => <span className="font-medium tabular-nums">{r.amount.toLocaleString()}</span>, sortValue: (r) => r.amount },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  const entries = useCollection(journalEntriesStore);
  return (
    <DataTablePage
      title="Journals"
      description="Accounting entries behind every business event."
      searchPlaceholder="Search entry…"
      searchKeys={(r) => `${r.entry} ${r.debit} ${r.credit}`}
      columns={columns}
      rows={entries}
      collection={journalEntriesStore}
      action={<JournalEntryForm />}
    />
  );
}
