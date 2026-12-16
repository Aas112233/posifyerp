"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { BanIcon, PencilIcon, PrinterIcon, RotateCcwIcon } from "lucide-react";
import { toast } from "sonner";

import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import type { RowAction } from "@/components/shared/row-actions";
import { StatusBadge } from "@/components/shared/status-badge";
import { SaleDetailDialog } from "@/components/screens/sale-detail-dialog";
import { SaleEditDialog } from "@/components/screens/sale-edit-dialog";
import { SaleVoidDialog } from "@/components/screens/sale-void-dialog";
import { printReceipt } from "@/lib/pos/api";
import { printReceiptPaper } from "@/lib/print-receipt";
import { formatMoneyString } from "@/lib/utils";

/**
 * The rows the server read, exactly as they arrived.
 *
 * WHY THE TYPE LIVES HERE AND NOT NEXT TO THE QUERY
 *   The matching DTO is exported from `src/lib/server/services/sales.ts`, and that module
 *   imports `server-only`. An `import type` would be erased by the compiler and would work,
 *   but it would also leave a client bundle whose graph names the database layer — the one
 *   coupling this project says the client must never acquire. A five-field row type is the
 *   cheaper price, and the build fails loudly if the two drift.
 */
export type SaleRowView = {
  id: string;
  receiptNo: string;
  /** ISO instant the sale was keyed. The trading day is `saleOn`, and they differ. */
  at: string;
  saleOn: string;
  customerName: string | null;
  staffName: string | null;
  branchName: string | null;
  itemCount: number;
  tenderMethods: string[];
  /** A decimal STRING, straight from `numeric(14,2)`. See `formatMoneyString()`. */
  total: string;
  status: string;
};

/** `gift_card` reads better on a receipt than `gift card`, and `mobile_money` than nothing. */
function tenders(methods: string[]) {
  if (methods.length === 0) return "—";
  return methods
    .slice()
    .sort()
    .map((method) => method.replaceAll("_", " "))
    .join(" + ");
}

const columns: Column<SaleRowView>[] = [
  {
    key: "receiptNo",
    header: "Receipt",
    cell: (row) => <span className="font-mono text-xs">{row.receiptNo}</span>,
    sortValue: (row) => row.receiptNo,
  },
  {
    key: "at",
    header: "Date",
    cell: (row) =>
      new Date(row.at).toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }),
    sortValue: (row) => row.at,
  },
  {
    key: "customer",
    header: "Customer",
    cell: (row) => row.customerName ?? <span className="text-muted-foreground">Walk-in</span>,
    sortValue: (row) => row.customerName ?? "",
  },
  { key: "staff", header: "Staff", cell: (row) => row.staffName ?? "—", sortValue: (row) => row.staffName ?? "" },
  { key: "branch", header: "Branch", cell: (row) => row.branchName ?? "—", sortValue: (row) => row.branchName ?? "" },
  { key: "items", header: "Items", align: "right", cell: (row) => row.itemCount, sortValue: (row) => row.itemCount },
  { key: "method", header: "Method", cell: (row) => tenders(row.tenderMethods), sortValue: (row) => tenders(row.tenderMethods) },
  {
    key: "total",
    header: "Total",
    align: "right",
    cell: (row) => <span className="font-medium tabular-nums">{formatMoneyString(row.total)}</span>,
    // The string sorts wrong as text ("9.00" after "10.00"), and parsing it to a number for a
    // sort would not touch the amount itself — ordering does not have to be exact money maths.
    sortValue: (row) => Number(row.total),
  },
  { key: "status", header: "Status", align: "right", cell: (row) => <StatusBadge status={row.status} /> },
];

export type SaleTablePermissions = {
  /** `sales.create` — correct who a receipt belongs to. */
  canEdit: boolean;
  /** `sales.backdate` — move a receipt to another trading day. */
  canBackdate: boolean;
  /** `sales.void` or `sales.void_own` — reverse a receipt. */
  canVoid: boolean;
  /** The returns endpoint is guarded by `sales.void`. */
  canReturn: boolean;
};

export function SalesTable({
  rows,
  hasMore,
  permissions,
}: {
  rows: SaleRowView[];
  hasMore: boolean;
  permissions: SaleTablePermissions;
}) {
  const router = useRouter();
  const [viewing, setViewing] = React.useState<SaleRowView | null>(null);
  const [editing, setEditing] = React.useState<SaleRowView | null>(null);
  const [voiding, setVoiding] = React.useState<SaleRowView | null>(null);
  const [printingId, setPrintingId] = React.useState<string | null>(null);

  // The rows come from a server component; a refresh re-runs that read so a void or an
  // edit is visible in the list without a full page reload.
  const refresh = React.useCallback(() => router.refresh(), [router]);

  async function reprint(row: SaleRowView) {
    setPrintingId(row.id);
    try {
      const paper = await printReceipt(row.id);
      printReceiptPaper(paper);
      toast.success(`${paper.receiptNo} sent to the printer.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The receipt could not be printed.");
    } finally {
      setPrintingId(null);
    }
  }

  // View is built into the table and calls this instead of its generic column dump, so
  // opening a receipt shows the lines, tenders and return history the row does not carry.
  // Edit and Delete are NOT passed as `onEdit`/`onDelete`: Edit is state-aware (a voided
  // receipt is closed) and there is no Delete on a legal document — Void is the undo.
  const rowActions = (row: SaleRowView): RowAction<SaleRowView>[] => {
    const actions: RowAction<SaleRowView>[] = [];
    if (permissions.canEdit) {
      actions.push({
        label: "Edit",
        icon: PencilIcon,
        disabled: row.status === "voided",
        onClick: (target) => setEditing(target),
      });
    }
    if (permissions.canVoid) {
      actions.push({
        label: "Void sale",
        icon: BanIcon,
        destructive: true,
        disabled: row.status !== "completed",
        onClick: (target) => setVoiding(target),
      });
    }
    if (permissions.canReturn) {
      actions.push({
        label: "Record return",
        icon: RotateCcwIcon,
        disabled: row.status !== "completed" && row.status !== "part_returned",
        onClick: (target) => router.push(`/sales/returns?receipt=${encodeURIComponent(target.receiptNo)}`),
      });
    }
    actions.push({
      label: printingId === row.id ? "Printing…" : "Reprint receipt",
      icon: PrinterIcon,
      disabled: printingId === row.id,
      onClick: (target) => void reprint(target),
    });
    return actions;
  };

  return (
    <>
      <DataTablePage
        title="All Sales"
        description={
          hasMore
            ? "The 200 most recent receipts, returns and voids on your branch. Older ones are one page away."
            : "Every sale, return and void on your branch."
        }
        searchPlaceholder="Search receipt, customer or staff…"
        searchKeys={(row) => `${row.receiptNo} ${row.customerName ?? ""} ${row.staffName ?? ""} ${tenders(row.tenderMethods)}`}
        columns={columns}
        rows={rows}
        rowLabel={(row) => row.receiptNo}
        emptyMessage="No receipts on this branch yet. Sales appear here as the counter rings them."
        onView={(row) => setViewing(row)}
        rowActions={rowActions}
      />

      {viewing && (
        <SaleDetailDialog
          key={viewing.id}
          saleId={viewing.id}
          open
          onOpenChange={(open) => {
            if (!open) setViewing(null);
          }}
          canEdit={permissions.canEdit}
          canVoid={permissions.canVoid}
          onEdit={() => {
            setEditing(viewing);
            setViewing(null);
          }}
          onVoid={() => {
            setVoiding(viewing);
            setViewing(null);
          }}
        />
      )}

      {editing && (
        <SaleEditDialog
          key={editing.id}
          saleId={editing.id}
          open
          onOpenChange={(open) => {
            if (!open) setEditing(null);
          }}
          canBackdate={permissions.canBackdate}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      )}

      {voiding && (
        <SaleVoidDialog
          key={voiding.id}
          sale={{ id: voiding.id, receiptNo: voiding.receiptNo, total: voiding.total }}
          open
          onOpenChange={(open) => {
            if (!open) setVoiding(null);
          }}
          onVoided={() => {
            setVoiding(null);
            refresh();
          }}
        />
      )}
    </>
  );
}
