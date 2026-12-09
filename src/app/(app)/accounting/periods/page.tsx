"use client";

import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import { ClosePeriodDialog } from "@/components/forms/accounting-forms";
import { periodsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";

type Row = { id: string; period: string; from: string; to: string; status: string };

const rows: Row[] = [
  { id: "p-1", period: "December 2026", from: "2026-12-01", to: "2026-12-31", status: "pending" },
  { id: "p-2", period: "November 2026", from: "2026-11-01", to: "2026-11-30", status: "open" },
  { id: "p-3", period: "October 2026", from: "2026-10-01", to: "2026-10-31", status: "approved" },
  { id: "p-4", period: "September 2026", from: "2026-09-01", to: "2026-09-30", status: "approved" },
];

const columns: Column<Row>[] = [
  { key: "period", header: "Period", cell: (r) => <span className="font-medium">{r.period}</span>, sortValue: (r) => r.period },
  { key: "from", header: "From", cell: (r) => r.from },
  { key: "to", header: "To", cell: (r) => r.to },
  { key: "status", header: "Status", align: "right", cell: (r) => (
      <div className="flex items-center justify-end gap-2">
        <StatusBadge status={r.status} />
        {r.status === "pending" && <ClosePeriodDialog period={r} />}
      </div>
    ) },
];

export default function Page() {
  const periods = useCollection(periodsStore);
  return (
    <DataTablePage
      title="Fiscal Periods"
      description="Close months once the books are right."
      searchPlaceholder="Search period…"
      searchKeys={(r) => r.period}
      columns={columns}
      rows={periods}
      collection={periodsStore}
    />
  );
}
