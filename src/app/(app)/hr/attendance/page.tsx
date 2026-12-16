"use client";

// The attendance register.
//
// WHAT THIS REGISTER DECIDES AND WHAT IT DOES NOT
//   It records when somebody arrived and when they left, on which day, and what the
//   recorder said about it. It does NOT decide who was late: "late by how much" is the
//   shop's shift pattern, which no part of this system holds, so the state is what the
//   recorder chose and never something worked out here. There is no punch clock here
//   either — the times are typed on the counter's own machine, in the shop's own clock.
//
// WHY A CORRECTION NEEDS A REASON
//   A day of hours that can be altered without saying why is a day nobody can defend
//   to an auditor or to the person whose pay it moved. The server keeps the reason
//   with the values before and after the change, and the correction is refused without
//   one.
//
// WHY THE REGISTERED-BY COLUMN IS THERE
//   A day on this register is a statement about a person, made by somebody. A day with
//   no name on it cannot be questioned, and a correction that replaces the recorder is
//   a correction nobody can trace.

import * as React from "react";

import { AttendanceCorrectionDialog, AttendanceForm } from "@/components/forms/hr-forms";
import { ServerTable, type ServerColumn } from "@/components/shared/server-table";
import { StatusBadge } from "@/components/shared/status-badge";
import { listAttendance, type AttendanceRow } from "@/lib/api/hr";
import type { PageParams } from "@/lib/api/use-server-page";
import { formatDay } from "@/lib/dates";

/** An instant as the shop's clock reads it — the browser on the counter is the shop's machine. */
function clockTime(iso: string | null): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
}

/** Minutes as hours and minutes, without a fraction of an hour nobody can type back. */
function worked(minutes: number | null): string {
  if (minutes === null) return "—";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `${hours}h ${String(rest).padStart(2, "0")}m`;
}

const columns: ServerColumn<AttendanceRow>[] = [
  {
    key: "staffName",
    header: "Employee",
    cell: (row) => <span className="font-medium">{row.staffName}</span>,
  },
  {
    key: "workDate",
    header: "Date",
    cell: (row) => <span className="tabular-nums">{formatDay(row.workDate, { short: true })}</span>,
  },
  {
    key: "clockIn",
    header: "In",
    align: "right",
    cell: (row) => <span className="tabular-nums">{clockTime(row.clockIn)}</span>,
  },
  {
    key: "clockOut",
    header: "Out",
    align: "right",
    cell: (row) => <span className="tabular-nums">{clockTime(row.clockOut)}</span>,
  },
  {
    key: "workedMinutes",
    header: "Worked",
    align: "right",
    cell: (row) => <span className="tabular-nums">{worked(row.workedMinutes)}</span>,
  },
  {
    key: "state",
    header: "State",
    align: "right",
    cell: (row) => (row.state ? <StatusBadge status={row.state} /> : <span className="text-muted-foreground">—</span>),
  },
  {
    key: "recordedByName",
    header: "Recorded by",
    cell: (row) => <span className="text-muted-foreground">{row.recordedByName ?? "—"}</span>,
  },
];

export default function Page() {
  const [correcting, setCorrecting] = React.useState<AttendanceRow | null>(null);
  const [reloadKey, setReloadKey] = React.useState(0);
  const reload = () => setReloadKey((key) => key + 1);

  const fetchAttendance = React.useCallback(
    (params: PageParams) =>
      listAttendance({
        q: params.q,
        cursor: params.cursor,
        limit: params.limit,
      }),
    [],
  );

  return (
    <>
      <ServerTable<AttendanceRow>
        title="Attendance"
        description="Who was in, when they arrived and when they left. One entry per person per day."
        searchPlaceholder="Search employee…"
        columns={columns}
        fetcher={fetchAttendance}
        reloadKey={reloadKey}
        emptyMessage="No days recorded yet."
        action={<AttendanceForm onSaved={reload} />}
        rowActions={(row) => [
          {
            label: "Correct",
            onSelect: () => setCorrecting(row),
          },
        ]}
      />
      {correcting && (
        <AttendanceCorrectionDialog
          key={correcting.id}
          entry={correcting}
          open
          onOpenChange={(open) => {
            if (!open) setCorrecting(null);
          }}
          onCorrected={reload}
        />
      )}
    </>
  );
}
