"use client";

import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import { ExpenseForm } from "@/components/forms/expense-form";
import { expensesStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import type { Expense } from "@/types";
import { formatCurrency } from "@/lib/utils";

const columns: Column<Expense>[] = [
  { key: "at", header: "Date", cell: (r) => r.at, sortValue: (r) => r.at },
  { key: "category", header: "Category", cell: (r) => <span className="font-medium">{r.categoryName}</span>, sortValue: (r) => r.categoryName },
  { key: "description", header: "Description", cell: (r) => <span className="max-w-[240px] truncate">{r.description}</span> },
  { key: "paidFrom", header: "Paid from", cell: (r) => r.paidFrom },
  { key: "staff", header: "Recorded by", cell: (r) => r.staffName },
  { key: "amount", header: "Amount", align: "right", cell: (r) => <span className="font-medium tabular-nums">{formatCurrency(r.amount)}</span>, sortValue: (r) => r.amount },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  const expenses = useCollection(expensesStore);
  return (
    <DataTablePage
      title="Expenses"
      description="Money going out of the business, by category."
      searchPlaceholder="Search expense…"
      searchKeys={(r) => `${r.categoryName} ${r.description} ${r.paidFrom}`}
      columns={columns}
      rows={expenses}
      collection={expensesStore}
      action={<ExpenseForm />}
      editWithForm
    />
  );
}
