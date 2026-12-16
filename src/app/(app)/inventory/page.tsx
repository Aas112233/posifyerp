"use client";

// Stock on the shelf, at the branch the session belongs to.
//
// WHY THERE IS NO BRANCH COLUMN AND NO BRANCH FILTER
//   The endpoint answers for the caller's branch only — the branch is a fact about the
//   session, not a parameter. A column showing "Depot" on every row would be a constant
//   pretending to be data, and a picker would be a way to read another shop's shelf.
//
// WHY THE INTEGRITY PANEL IS GONE
//   It ran `auditInventory()` over the in-browser store: one pass over every stock row plus a
//   movement window, on the main thread, to produce a list of disagreements. There is no
//   in-browser store any more, and the check was always the wrong shape for this data — its
//   own comment said the real backend would read the results of a scheduled job. That job does
//   not exist yet; when it does, the panel comes back reading its output.

import { useRouter } from "next/navigation";
import { ServerTable, type ServerColumn } from "@/components/shared/server-table";
import { StatusBadge } from "@/components/shared/status-badge";
import { listStock, type StockRow } from "@/lib/api/inventory";
import { cn, formatQuantityString } from "@/lib/utils";

/** The endpoint identifies a row by product; the table needs a row key. */
type Row = StockRow & { id: string };

const columns: ServerColumn<Row>[] = [
  {
    key: "name",
    header: "Product",
    cell: (r) => <span className="font-medium">{r.name}</span>,
  },
  {
    key: "sku",
    header: "SKU",
    cell: (r) => <span className="font-mono text-xs">{r.sku}</span>,
  },
  {
    key: "onHand",
    header: "On hand",
    align: "right",
    // A negative shelf count means the ledger and the shelf already disagree, which is exactly
    // the number an operator must not skim past.
    cell: (r) => (
      <span
        className={cn(
          "font-medium tabular-nums",
          Number(r.onHand) < 0 && "text-red-600 dark:text-red-400",
        )}
      >
        {formatQuantityString(r.onHand)}
      </span>
    ),
  },
  {
    key: "reserved",
    header: "Reserved",
    align: "right",
    cell: (r) => <span className="tabular-nums text-muted-foreground">{formatQuantityString(r.reserved)}</span>,
  },
  {
    key: "reorder",
    header: "Reorder at",
    align: "right",
    cell: (r) => <span className="tabular-nums text-muted-foreground">{formatQuantityString(r.reorderPoint)}</span>,
  },
  {
    key: "status",
    header: "Status",
    align: "right",
    cell: (r) => <StatusBadge status={r.status} />,
  },
];

export default function Page() {
  const router = useRouter();

  return (
    <ServerTable<Row>
      title="Stock"
      description="On-hand quantities at this branch, in base units."
      searchPlaceholder="Search product or SKU…"
      columns={columns}
      // No `sortKey` on any column: the endpoint orders by product name because that is the
      // index it walks. A clickable header the server cannot honour is a dead control.
      fetcher={async ({ cursor, limit, q }) => {
        const page = await listStock({ cursor, limit, q });
        return { ...page, rows: page.rows.map((row) => ({ ...row, id: row.productId })) };
      }}
      primaryAction={{
        label: "Adjust stock",
        onClick: () => router.push("/inventory/adjustments"),
      }}
    />
  );
}
