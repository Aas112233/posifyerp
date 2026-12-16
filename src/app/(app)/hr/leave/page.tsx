"use client";

// The leave register.
//
// WHAT THIS REGISTER IS NOT
//   It is not an allowance ledger. Nothing here knows how many days a person is entitled
//   to, how many they have left, or whether they may ask — the shop owns that policy
//   and has not given it to this system, and a screen that invented a balance would
//   be a balance the shop never agreed to. What is here is the request, the dates, the
//   kind of absence and the decision that was made on it.
//
// WHY THE DAYS ARE THE SERVER'S FIGURE
//   The number of days is worked out from the two dates inside the transaction that
//   writes the row, so the request and the paper it lands on cannot disagree. The
//   screen shows what the server sent; it never counts for itself.
//
// WHY A REQUEST IS DECIDED ONCE
//   A second decision on the same request is refused, not applied on top of the first.
//   Changing an outcome is a new request. The decider, the moment and the note are on
//   the row, because "who said no, and when" is the question a refusal is asked.

import * as React from "react";

import { LeaveDecisionDialog, LeaveForm } from "@/components/forms/hr-forms";
import { ServerTable, type ServerColumn } from "@/components/shared/server-table";
import { StatusBadge } from "@/components/shared/status-badge";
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
    // Calendar days, inclusive — the server's figure, not a count made here.
    cell: (row) => <span className="tabular-nums">{row.days}</span>,
  },
  {
    key: "reason",
    header: "Reason",
    cell: (row) => <span className="text-muted-foreground">{row.reason ?? "—"}</span>,
  },
  {
    key: "decidedBy",
    header: "Decided by",
    cell: (row) => <span className="text-muted-foreground">{row.decidedByName ?? "—"}</span>,
  },
  {
    key: "state",
    header: "State",
    align: "right",
    cell: (row) => <StatusBadge status={row.state} />,
  },
];

export default function Page() {
  const [deciding, setDeciding] = React.useState<{ request: LeaveRow; decision: "approved" | "declined" } | null>(null);
  const [reloadKey, setReloadKey] = React.useState(0);
  const reload = () => setReloadKey((key) => key + 1);

  const fetchLeave = React.useCallback(
    (params: PageParams) =>
      listLeave({
        q: params.q,
        cursor: params.cursor,
        limit: params.limit,
      }),
    [],
  );

  return (
    <>
      <ServerTable<LeaveRow>
        title="Leave"
        description="Absence requested, and what was decided about it. The number of days is worked out from the dates."
        searchPlaceholder="Search employee or reason…"
        columns={columns}
        fetcher={fetchLeave}
        reloadKey={reloadKey}
        emptyMessage="No leave requests match."
        action={<LeaveForm onSaved={reload} />}
        rowActions={(row) =>
          row.state === "pending"
            ? [
                {
                  label: "Approve",
                  onSelect: () => setDeciding({ request: row, decision: "approved" }),
                },
                {
                  label: "Decline",
                  destructive: true,
                  onSelect: () => setDeciding({ request: row, decision: "declined" }),
                },
              ]
            : []
        }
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
