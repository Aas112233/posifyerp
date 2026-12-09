"use client";

import { ClaimForm } from "@/components/forms/hr-forms";
import { claimsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";

type Row = { id: string; who: string; title: string; amount: number; date: string; status: string };

const rows: Row[] = [
  { id: "cl-1", who: "Demo Cashier", title: "Delivery fuel reimbursement", amount: 45, date: "Dec 7", status: "pending" },
  { id: "cl-2", who: "Demo Manager", title: "Office supplies", amount: 86.4, date: "Dec 5", status: "approved" },
  { id: "cl-3", who: "Sara Tesfaye", title: "Customer lunch", amount: 120, date: "Dec 2", status: "declined" },
];

const columns: Column<Row>[] = [
  { key: "who", header: "Employee", cell: (r) => <span className="font-medium">{r.who}</span>, sortValue: (r) => r.who },
  { key: "title", header: "Claim", cell: (r) => <span className="max-w-[260px] truncate">{r.title}</span> },
  { key: "amount", header: "Amount", align: "right", cell: (r) => <span className="font-medium tabular-nums">{r.amount.toFixed(2)}</span>, sortValue: (r) => r.amount },
  { key: "date", header: "Submitted", cell: (r) => r.date, sortValue: (r) => r.date },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  const claims = useCollection(claimsStore);
  return (
    <DataTablePage
      title="Claims"
      description="Expenses employees have asked to be reimbursed."
      searchPlaceholder="Search claim…"
      searchKeys={(r) => `${r.who} ${r.title}`}
      columns={columns}
      rows={claims}
      collection={claimsStore}
      action={<ClaimForm />}
    />
  );
}
