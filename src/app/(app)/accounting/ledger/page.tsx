"use client";

import { DataTablePage, type Column } from "@/components/shared/data-table-page";

type Row = { id: string; date: string; account: string; description: string; debit: number; credit: number; balance: number };

const rows: Row[] = [
  { id: "l-1", date: "Dec 8", account: "1000 · Cash drawer", description: "Daily sales posting", debit: 918.36, credit: 0, balance: 135308.66 },
  { id: "l-2", date: "Dec 8", account: "1000 · Cash drawer", description: "Cash payout", debit: 0, credit: 45, balance: 134390.3 },
  { id: "l-3", date: "Dec 7", account: "1000 · Cash drawer", description: "Cash sale deposit", debit: 8430.5, credit: 0, balance: 134435.3 },
];

const columns: Column<Row>[] = [
  { key: "date", header: "Date", cell: (r) => r.date, sortValue: (r) => r.date },
  { key: "account", header: "Account", cell: (r) => <span className="font-mono text-xs">{r.account}</span> },
  { key: "description", header: "Description", cell: (r) => <span className="max-w-[260px] truncate">{r.description}</span> },
  { key: "debit", header: "Debit", align: "right", cell: (r) => <span className="tabular-nums">{r.debit ? r.debit.toLocaleString() : "—"}</span>, sortValue: (r) => r.debit },
  { key: "credit", header: "Credit", align: "right", cell: (r) => <span className="tabular-nums">{r.credit ? r.credit.toLocaleString() : "—"}</span>, sortValue: (r) => r.credit },
  { key: "balance", header: "Balance", align: "right", cell: (r) => <span className="font-medium tabular-nums">{r.balance.toLocaleString()}</span>, sortValue: (r) => r.balance },
];

export default function Page() {
  return (
    <DataTablePage
      title="General Ledger"
      description="Every posting across every account, in order."
      searchPlaceholder="Search ledger…"
      searchKeys={(r) => `${r.account} ${r.description}`}
      columns={columns}
      rows={rows}
    />
  );
}
