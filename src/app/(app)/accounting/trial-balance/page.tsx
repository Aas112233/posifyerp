"use client";

import { DataTablePage, type Column } from "@/components/shared/data-table-page";

type Row = { id: string; code: string; name: string; debit: number; credit: number };

const rows: Row[] = [
  { id: "t-1", code: "1000", name: "Cash drawer", debit: 135308.66, credit: 0 },
  { id: "t-2", code: "1001", name: "Bank account", debit: 0, credit: 48412.71 },
  { id: "t-3", code: "1200", name: "Inventory", debit: 88450.2, credit: 0 },
  { id: "t-4", code: "2100", name: "Accounts payable", debit: 0, credit: 614900 },
  { id: "t-5", code: "4000", name: "Sales revenue", debit: 0, credit: 3705.51 },
  { id: "t-6", code: "5000", name: "Cost of sales", debit: 2458.69, credit: 0 },
];

const columns: Column<Row>[] = [
  { key: "code", header: "Code", cell: (r) => <span className="font-mono text-xs">{r.code}</span>, sortValue: (r) => r.code },
  { key: "name", header: "Account", cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
  { key: "debit", header: "Debit", align: "right", cell: (r) => <span className="tabular-nums">{r.debit ? r.debit.toLocaleString() : "—"}</span>, sortValue: (r) => r.debit },
  { key: "credit", header: "Credit", align: "right", cell: (r) => <span className="tabular-nums">{r.credit ? r.credit.toLocaleString() : "—"}</span>, sortValue: (r) => r.credit },
];

export default function Page() {
  const totalDebit = rows.reduce((s, r) => s + r.debit, 0);
  const totalCredit = rows.reduce((s, r) => s + r.credit, 0);
  return (
    <DataTablePage
      title="Trial Balance"
      description={`Total debits ${totalDebit.toLocaleString()} · total credits ${totalCredit.toLocaleString()}`}
      searchPlaceholder="Search account…"
      searchKeys={(r) => `${r.code} ${r.name}`}
      columns={columns}
      rows={rows}
    />
  );
}
