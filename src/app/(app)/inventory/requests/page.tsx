"use client";

import { CheckIcon } from "lucide-react";
import { approveTransferRequest, cancelTransferRequest, InventoryError } from "@/lib/data/inventory";
import { TransferRequestForm } from "@/components/forms/inventory-forms";
import { transfersStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import type { StockTransfer } from "@/types";
import { toast } from "sonner";

// Requests live in the same store as executed transfers, distinguished by
// status — one document type, one reference sequence, two screens. This one
// shows the open paper (requested / declined); the Transfers screen shows
// only movements that actually happened.
const columns: Column<StockTransfer>[] = [
  { key: "ref", header: "Request", cell: (r) => <span className="font-mono text-xs font-medium">{r.reference}</span>, sortValue: (r) => r.reference },
  { key: "at", header: "Wanted on", cell: (r) => new Date(r.at).toLocaleDateString("en-US", { month: "short", day: "numeric" }), sortValue: (r) => r.at },
  {
    key: "route",
    header: "Route",
    cell: (r) => (
      <span>
        {r.fromBranchName} <span className="text-muted-foreground">→</span> {r.toBranchName}
      </span>
    ),
  },
  {
    key: "items",
    header: "Items",
    align: "right",
    cell: (r) => (
      <span title={r.lines.map((l) => `${l.quantity} × ${l.productName}${l.unitName ? ` (${l.quantity} ${l.unitName}${l.fraction ? `×${l.fraction}` : ""} typed)` : ""}`).join("\n")}>
        {r.lines.length} line{r.lines.length === 1 ? "" : "s"} · {r.lines.reduce((s, l) => s + l.quantity, 0)} units
      </span>
    ),
    sortValue: (r) => r.lines.length,
  },
  { key: "staff", header: "Requested by", cell: (r) => r.staffName },
  { key: "notes", header: "Notes", cell: (r) => <span className="max-w-[240px] truncate text-muted-foreground">{r.notes || "—"}</span> },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status === "requested" ? "pending" : r.status} /> },
];

export default function Page() {
  const rows = useCollection(transfersStore).filter((t) => t.status === "requested" || t.status === "declined");
  return (
    <DataTablePage
      title="Transfer Requests"
      description="Stock moves asked for but not yet made. Nothing here has touched a shelf or the movement ledger."
      searchPlaceholder="Search request…"
      searchKeys={(r) => `${r.reference} ${r.fromBranchName} ${r.toBranchName} ${r.notes ?? ""}`}
      columns={columns}
      rows={rows}
      // No `collection` prop: rows leave this screen by decision (decline),
      // never by silent deletion of someone's request.
      emptyMessage="No open transfer requests."
      rowActions={(r) =>
        r.status === "requested"
          ? [
              {
                label: "Approve & transfer",
                icon: CheckIcon,
                onClick: () => {
                  try {
                    const done = approveTransferRequest(r.id);
                    toast.success(
                      `${done.reference} approved — ${done.lines.reduce((s, l) => s + l.quantity, 0)} units moved from ${done.fromBranchName} to ${done.toBranchName}.`,
                    );
                  } catch (error) {
                    if (error instanceof InventoryError)
                      toast.error(`Cannot approve ${r.reference}: ${error.message}`);
                    else throw error;
                  }
                },
              },
              {
                label: "Decline",
                destructive: true,
                onClick: () => {
                  if (cancelTransferRequest(r.id)) toast.success(`${r.reference} declined — nothing was moved.`);
                },
              },
            ]
          : []
      }
      action={<TransferRequestForm />}
    />
  );
}
