"use client";

import { AttendanceFixForm } from "@/components/forms/hr-forms";
import { attendanceStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import type { AttendanceEntry } from "@/types";

const columns: Column<AttendanceEntry>[] = [
  { key: "name", header: "Employee", cell: (r) => <span className="font-medium">{r.staffName}</span>, sortValue: (r) => r.staffName },
  { key: "date", header: "Date", cell: (r) => r.date, sortValue: (r) => r.date },
  { key: "clockIn", header: "Clock in", cell: (r) => r.clockIn ?? "—" },
  { key: "clockOut", header: "Clock out", cell: (r) => r.clockOut ?? "—" },
  { key: "hours", header: "Worked", align: "right", cell: (r) => <span className="tabular-nums">{r.workedHours}h</span>, sortValue: (r) => r.workedHours },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  const entries = useCollection(attendanceStore);
  return (
    <DataTablePage
      title="Attendance"
      description="Clock-ins, clock-outs and hours worked."
      searchPlaceholder="Search employee…"
      searchKeys={(r) => r.staffName}
      columns={columns}
      action={<AttendanceFixForm />}
      rows={entries}
      collection={attendanceStore}
    />
  );
}
