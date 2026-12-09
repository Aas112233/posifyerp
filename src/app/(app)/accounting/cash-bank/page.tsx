"use client";

import { CashTransferForm } from "@/components/forms/accounting-forms";
import { cashAccountsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";

type Row = { id: string; account: string; kind: string; balance: number };

const rows: Row[] = [
  { id: "cb-1", account: "Main cash drawer", kind: "Cash", balance: 135308.66 },
  { id: "cb-2", account: "Commercial Bank", kind: "Bank", balance: -48412.71 },
  { id: "cb-3", account: "Mobile wallet", kind: "Wallet", balance: 3250.4 },
  { id: "cb-4", account: "In transit to bank", kind: "Transit", balance: -100 },
];

const columns: Column<Row>[] = [
  { key: "account", header: "Account", cell: (r) => <span className="font-medium">{r.account}</span>, sortValue: (r) => r.account },
  { key: "kind", header: "Kind", cell: (r) => r.kind },
  { key: "balance", header: "Balance", align: "right", cell: (r) => <span className={r.balance < 0 ? "font-medium tabular-nums text-red-600 dark:text-red-400" : "font-medium tabular-nums"}>{r.balance.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>, sortValue: (r) => r.balance },
];

export default function Page() {
  const accounts = useCollection(cashAccountsStore);
  return (
    <DataTablePage
      title="Cash & Bank"
      description="Cash drawers, bank accounts and wallets."
      searchPlaceholder="Search account…"
      searchKeys={(r) => `${r.account} ${r.kind}`}
      columns={columns}
      rows={accounts}
      collection={cashAccountsStore}
      action={<CashTransferForm />}
    />
  );
}
