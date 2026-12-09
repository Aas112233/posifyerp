"use client";

import { OwnerLoanForm } from "@/components/forms/accounting-forms";
import { ownerLoansStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";

type Row = { id: string; date: string; kind: string; amount: number; note: string };

const columns: Column<Row>[] = [
  { key: "date", header: "Date", cell: (r) => r.date, sortValue: (r) => r.date },
  { key: "kind", header: "Type", cell: (r) => <span className="font-medium">{r.kind}</span> },
  { key: "amount", header: "Amount", align: "right", cell: (r) => <span className="font-medium tabular-nums">{r.amount.toLocaleString()}</span>, sortValue: (r) => r.amount },
  { key: "note", header: "Note", cell: (r) => <span className="max-w-[240px] truncate text-muted-foreground">{r.note}</span> },
];

export default function Page() {
  const loans = useCollection(ownerLoansStore);
  const net = loans.reduce((s, r) => s + r.amount, 0);
  return (
    <DataTablePage
      title="Owner Loans"
      description={`Owner's money in less out: ${net.toLocaleString()}`}
      searchPlaceholder="Search entry…"
      searchKeys={(r) => `${r.kind} ${r.note}`}
      columns={columns}
      rows={loans}
      collection={ownerLoansStore}
      action={<OwnerLoanForm />}
    />
  );
}
