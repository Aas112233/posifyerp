"use client";

import { DataTablePage, type Column } from "@/components/shared/data-table-page";

type Row = { id: string; date: string; description: string; in: number; out: number };

const rows: Row[] = [
  { id: "cb-1", date: "Dec 8", description: "Cash sales deposited", in: 8430.5, out: 0 },
  { id: "cb-2", date: "Dec 8", description: "Cash payout", in: 0, out: 45 },
  { id: "cb-3", date: "Dec 7", description: "Cash sales deposited", in: 12480.25, out: 0 },
  { id: "cb-4", date: "Dec 7", description: "Petty cash — supplies", in: 0, out: 120 },
];

const columns: Column<Row>[] = [
  { key: "date", header: "Date", cell: (r) => r.date, sortValue: (r) => r.date },
  { key: "description", header: "Description", cell: (r) => <span className="font-medium">{r.description}</span> },
  { key: "in", header: "Money in", align: "right", cell: (r) => <span className="tabular-nums text-emerald-600 dark:text-emerald-400">{r.in ? r.in.toLocaleString() : "—"}</span>, sortValue: (r) => r.in },
  { key: "out", header: "Money out", align: "right", cell: (r) => <span className="tabular-nums text-red-600 dark:text-red-400">{r.out ? r.out.toLocaleString() : "—"}</span>, sortValue: (r) => r.out },
];

export default function Page() {
  return (
    <DataTablePage
      title="Cash Book"
      description="Every movement through your cash drawers."
      searchPlaceholder="Search entry…"
      searchKeys={(r) => r.description}
      columns={columns}
      rows={rows}
    />
  );
}
