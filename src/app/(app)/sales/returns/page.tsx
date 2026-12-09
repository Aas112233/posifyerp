"use client";

import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { ReturnForm } from "@/components/forms/sales-forms";
import { returnsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import type { Sale } from "@/types";
import { formatCurrency } from "@/lib/utils";

const columns: Column<Sale>[] = [
  { key: "receiptNo", header: "Return", cell: (r) => <span className="font-mono text-xs">{r.receiptNo}</span>, sortValue: (r) => r.receiptNo },
  { key: "original", header: "For receipt", cell: (r) => <span className="font-mono text-xs text-muted-foreground">{r.originalReceiptNo ?? "—"}</span>, sortValue: (r) => r.originalReceiptNo ?? "" },
  { key: "at", header: "Date", cell: (r) => new Date(r.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }), sortValue: (r) => r.at },
  { key: "customer", header: "Customer", cell: (r) => r.customerName },
  {
    key: "items",
    header: "Items",
    align: "right",
    // Real line detail when the return knows it; older rows fall back to the count.
    cell: (r) =>
      r.lines?.length ? (
        <span title={r.lines.map((l) => `${l.quantity} × ${l.productName}`).join("\n")}>{r.lines.reduce((s, l) => s + l.quantity, 0)}</span>
      ) : (
        r.items
      ),
  },
  {
    key: "restocked",
    header: "Restocked",
    align: "right",
    cell: (r) =>
      r.restocked === undefined ? (
        <span className="text-xs text-muted-foreground">—</span>
      ) : r.restocked ? (
        <Badge variant="success">Added to stock</Badge>
      ) : (
        <Badge variant="warning">Not restocked</Badge>
      ),
  },
  { key: "method", header: "Refunded via", cell: (r) => r.method },
  { key: "total", header: "Refunded", align: "right", cell: (r) => <span className="font-medium tabular-nums text-red-600 dark:text-red-400">-{formatCurrency(r.total)}</span>, sortValue: (r) => r.total },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status === "completed" ? "part_returned" : r.status} /> },
];

export default function Page() {
  const returns = useCollection(returnsStore);
  return (
    <DataTablePage
      title="Returns"
      description="Sales returns and refunds across your branches. Restocked returns add the goods back to branch stock; the rest are money-only."
      searchPlaceholder="Search return…"
      searchKeys={(r) => `${r.receiptNo} ${r.customerName} ${r.originalReceiptNo ?? ""}`}
      columns={columns}
      rows={returns}
      // No `collection` here on purpose: a return row is money history. The
      // table's built-in delete would erase a refund; corrections go through
      // the ledger, never through row deletion.
      emptyMessage="No returns recorded yet."
      action={<ReturnForm />}
    />
  );
}
