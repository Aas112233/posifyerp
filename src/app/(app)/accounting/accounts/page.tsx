"use client";

import { AccountForm } from "@/components/forms/accounting-forms";
import { accountsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";

type Row = { id: string; code: string; name: string; type: string; balance: number };

const rows: Row[] = [
  { id: "a-1", code: "1000", name: "Cash drawer", type: "Asset", balance: 135308.66 },
  { id: "a-2", code: "1001", name: "Bank account", type: "Asset", balance: -48412.71 },
  { id: "a-3", code: "1200", name: "Inventory", type: "Asset", balance: 88450.2 },
  { id: "a-4", code: "2100", name: "Accounts payable", type: "Liability", balance: 614900 },
  { id: "a-5", code: "4000", name: "Sales revenue", type: "Income", balance: 3705.51 },
  { id: "a-6", code: "5000", name: "Cost of sales", type: "Expense", balance: 2458.69 },
  { id: "a-7", code: "6100", name: "Utilities", type: "Expense", balance: 180.4 },
];

const columns: Column<Row>[] = [
  { key: "code", header: "Code", cell: (r) => <span className="font-mono text-xs">{r.code}</span>, sortValue: (r) => r.code },
  { key: "name", header: "Account", cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
  { key: "type", header: "Type", cell: (r) => <span className="capitalize">{r.type}</span> },
  { key: "balance", header: "Balance", align: "right", cell: (r) => <span className="font-medium tabular-nums">{r.balance.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>, sortValue: (r) => r.balance },
];

export default function Page() {
  const accounts = useCollection(accountsStore);
  return (
    <DataTablePage
      title="Chart of Accounts"
      description="The ledger accounts everything posts against."
      searchPlaceholder="Search account…"
      searchKeys={(r) => `${r.code} ${r.name} ${r.type}`}
      columns={columns}
      rows={accounts}
      collection={accountsStore}
      action={<AccountForm />}
    />
  );
}
