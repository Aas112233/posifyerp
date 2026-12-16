"use client";

// The employee register.
//
// WHO IS ON THE REGISTER
//   A `staff` row: the same people who sign in at the till and in the back office. There
//   is no second table of employees to disagree with this one — see
//   `src/lib/server/services/employees.ts` for why the register IS the staff table.
//
// WHY THE SCREEN OFFERS NO DELETE
//   The endpoint refuses to delete anybody with a receipt, an attendance day or a leave
//   request behind them, and the answer it gives is "set them inactive instead" — the
//   paperwork still has to be able to say who it was. A button that mostly refuses is
//   noise, so retirement is the action offered here, and the delete stays on the API
//   for the row that was a typing mistake.
//
// WHY NO SALARY COLUMN
//   `employee_profiles.salary` exists in the schema and is read by nothing. A salary is
//   the most sensitive figure in this register and it belongs to the payroll module;
//   no screen here has earned the right to show it.
//
// WHY `invited` IS A STATE AND NOT A HALF-STATE
//   A person added here has no credential: there is no invitation mail in this system,
//   so the row says `invited` — on the roster, not able to sign in. The column shows
//   exactly that, and activating them before a password exists is refused by the
//   server, because an "active" row the sign-in page cannot admit is a contradiction
//   the register would be making.

import * as React from "react";
import { toast } from "sonner";

import { EmployeeEditDialog, EmployeeForm } from "@/components/forms/hr-forms";
import { ServerTable, type ServerColumn } from "@/components/shared/server-table";
import { StatusBadge } from "@/components/shared/status-badge";
import { newIdempotencyKey } from "@/lib/api/client";
import { listEmployees, updateEmployee, type EmployeeRow } from "@/lib/api/hr";
import type { PageParams } from "@/lib/api/use-server-page";
import { formatDay } from "@/lib/dates";

const columns: ServerColumn<EmployeeRow>[] = [
  {
    key: "name",
    header: "Employee",
    cell: (row) => <span className="font-medium">{row.name}</span>,
  },
  {
    key: "role",
    header: "Role",
    cell: (row) => row.roleName,
  },
  {
    key: "branch",
    header: "Branch",
    cell: (row) => row.branchName,
  },
  {
    key: "email",
    header: "Email",
    cell: (row) => <span className="text-muted-foreground">{row.email ?? "—"}</span>,
  },
  {
    key: "hiredOn",
    header: "Started",
    cell: (row) => <span className="tabular-nums">{row.hiredOn ? formatDay(row.hiredOn, { short: true }) : "—"}</span>,
  },
  {
    key: "pendingLeave",
    header: "Leave waiting",
    align: "right",
    // The count is the number of requests with no decision yet — read from the requests
    // themselves, not from a column somebody has to remember to keep in step.
    cell: (row) =>
      row.pendingLeave > 0 ? (
        <span className="font-medium tabular-nums text-amber-600 dark:text-amber-400">{row.pendingLeave}</span>
      ) : (
        <span className="tabular-nums text-muted-foreground">—</span>
      ),
  },
  {
    key: "status",
    header: "Status",
    align: "right",
    cell: (row) => <StatusBadge status={row.status} />,
  },
];

export default function Page() {
  const [editing, setEditing] = React.useState<EmployeeRow | null>(null);
  // The create and edit dialogs live outside the table, so they cannot ask it to reload;
  // bumping this key is how the current page is told it is stale.
  const [reloadKey, setReloadKey] = React.useState(0);
  const reload = () => setReloadKey((key) => key + 1);

  const fetchEmployees = React.useCallback(
    (params: PageParams) =>
      listEmployees({
        q: params.q,
        cursor: params.cursor,
        limit: params.limit,
      }),
    [],
  );

  return (
    <>
      <ServerTable<EmployeeRow>
        title="Employees"
        description="Everyone on the team, their role and their branch. A person added here cannot sign in until they have a password."
        searchPlaceholder="Search name, email or phone…"
        columns={columns}
        fetcher={fetchEmployees}
        reloadKey={reloadKey}
        emptyMessage="Nobody matches. Add someone, or clear the search."
        action={<EmployeeForm onSaved={reload} />}
        onEdit={(row) => setEditing(row)}
        rowActions={(row) => [
          {
            // An `invited` row has no sign-in to reactivate, so it is only ever retired.
            label: row.status === "active" || row.status === "invited" ? "Set inactive" : "Reactivate",
            onSelect: async () => {
              // `invited` rows are only ever retired: there is no credential to reactivate
              // yet, so "active" would be a state the sign-in page could not honour.
              const next = row.status === "inactive" ? "active" : "inactive";
              try {
                await updateEmployee(row.id, { status: next }, newIdempotencyKey("hr-employee-status"));
                reload();
                toast.success(`${row.name} is now ${next}`);
              } catch (error) {
                toast.error(error instanceof Error ? error.message : "The record was not changed.");
              }
            },
          },
        ]}
      />
      {editing && (
        <EmployeeEditDialog
          key={editing.id}
          employee={editing}
          open
          onOpenChange={(open) => {
            if (!open) setEditing(null);
          }}
          onSaved={reload}
        />
      )}
    </>
  );
}
