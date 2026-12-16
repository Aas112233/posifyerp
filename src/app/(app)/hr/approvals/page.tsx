"use client"

// The approvals queue.
//
// WHAT THIS SCREEN IS
//   The leave requests that have no decision yet — the shop's to-do list, one screen
//   away from the register they will end up in. It is the same endpoint as `/hr/leave`
//   with `state=pending`: a queue is not a second copy of the requests.
//
// WHY THERE IS NO OTHER APPROVAL HERE
//   Attendance corrections are recorded with their reason at the moment they are made,
//   and an employee is not an approval — a new row on the roster is a decision the
//   manager makes by adding somebody, and it is made on the register. Only leave has a
//   request that waits for somebody else to answer it, so only leave is here.
//
// WHY THE DECISION IS REFUSED THE SECOND TIME
//   A request is decided once. Changing an outcome is a new request, so a second
//   decision on the same row is answered with a refusal naming who decided it and when
//   — not applied on top of the first.

import * as React from "react";

import { LeaveDecisionDialog } from "@/components/forms/hr-forms";
import { ServerTable, type ServerColumn } from "@/components/shared/server-table";
import { listLeave, type LeaveRow } from "@/lib/api/hr";
import type { PageParams } from "@/lib/api/use-server-page";
import { formatDay } from "@/lib/dates";

const KIND_LABELS: Record<string, string> = {
  annual: "Annual",
  sick: "Sick",
  unpaid: "Unpaid",
  other: "Other",
};

const columns: ServerColumn<LeaveRow>[] = [
  {
    key: "staffName",
    header: "Employee",
    cell: (row) => <span className="font-medium">{row.staffName}</span>,
  },
  {
    key: "kind",
    header: "Type",
    cell: (row) => KIND_LABELS[row.kind] ?? row.kind,
  },
  {
    key: "range",
    header: "From → to",
    cell: (row) => (
      <span className="tabular-nums">
        {formatDay(row.startsOn, { short: true })} → {formatDay(row.endsOn, { short: true })}
      </span>
    ),
  },
  {
    key: "days",
    header: "Days",
    align: "right",
    cell: (row) => <span className="tabular-nums">{row.days}</span>,
  },
  {
    key: "reason",
    header: "Reason",
    cell: (row) => <span className="text-muted-foreground">{row.reason ?? "—"}</span>,
  },
];

export default function Page() {
  const [deciding, setDeciding] = React.useState<{ request: LeaveRow; decision: "approved" | "declined" } | null>(null);
  const [reloadKey, setReloadKey] = React.useState(0);
  const reload = () => setReloadKey((key) => key + 1);

  const fetchPending = React.useCallback(
    (params: PageParams) =>
      listLeave({
        q: params.q,
        cursor: params.cursor,
        limit: params.limit,
        state: "pending",
      }),
    [],
  );

  return (
    <>
      <ServerTable<LeaveRow>
        title="Approvals"
        description="Leave requests waiting for a decision. A request is decided once; a change of mind is a new request."
        searchPlaceholder="Search employee or reason…"
        columns={columns}
        fetcher={fetchPending}
        reloadKey={reloadKey}
        emptyMessage="Nothing is waiting for a decision."
        rowActions={(row) => [
          {
            label: "Approve",
            onSelect: () => setDeciding({ request: row, decision: "approved" }),
          },
          {
            label: "Decline",
            destructive: true,
            onSelect: () => setDeciding({ request: row, decision: "declined" }),
          },
        ]}
      />
      {deciding && (
        <LeaveDecisionDialog
          key={deciding.request.id}
          request={deciding.request}
          decision={deciding.decision}
          open
          onOpenChange={(open) => {
            if (!open) setDeciding(null);
          }}
          onDecided={reload}
        />
      )}
    </>
  );
}
