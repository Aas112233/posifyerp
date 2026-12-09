"use client";

import { toast } from "sonner";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import { OpenRegisterForm } from "@/components/forms/sales-forms";
import { registersStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import type { Register } from "@/types";
import { formatCurrency } from "@/lib/utils";

const columns: Column<Register>[] = [
  { key: "register", header: "Register", cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
  { key: "branch", header: "Branch", cell: (r) => r.branchName },
  { key: "openedBy", header: "Opened by", cell: (r) => r.openedBy },
  { key: "openedAt", header: "Opened", cell: (r) => new Date(r.openedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }), sortValue: (r) => r.openedAt },
  { key: "float", header: "Float", align: "right", cell: (r) => <span className="tabular-nums">{formatCurrency(r.float)}</span> },
  { key: "cashSales", header: "Cash sales", align: "right", cell: (r) => <span className="tabular-nums">{formatCurrency(r.cashSales)}</span>, sortValue: (r) => r.cashSales },
  { key: "expected", header: "Expected cash", align: "right", cell: (r) => <span className="font-medium tabular-nums">{formatCurrency(r.expectedCash)}</span> },
  {
    key: "variance",
    header: "Variance",
    align: "right",
    cell: (r) =>
      r.status === "closed" ? (
        <span className={r.variance ? "font-medium tabular-nums text-destructive" : "tabular-nums text-muted-foreground"}>
          {formatCurrency(r.variance ?? 0)}
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
    sortValue: (r) => r.variance ?? 0,
  },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  const registers = useCollection(registersStore);
  return (
    <DataTablePage
      title="Register Sessions"
      description="Every drawer session, open and closed. One row per shift: the count and the variance stay attached to the person who closed it."
      searchPlaceholder="Search register…"
      searchKeys={(r) => `${r.name} ${r.branchName} ${r.openedBy} ${r.closedBy ?? ""}`}
      columns={columns}
      rows={registers}
      collection={registersStore}
      // A shift is a financial record. It is closed, never deleted — removing the
      // row would erase the variance a manager still has to answer for, and would
      // pull the drawer out from under a till that still points at it.
      onDelete={() =>
        toast.error("A shift is a record, not a draft — close it instead of deleting it.")
      }
      action={<OpenRegisterForm />}
    />
  );
}
