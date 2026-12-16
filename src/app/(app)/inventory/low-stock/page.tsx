"use client";

// What needs reordering: every row at or below its reorder point.
//
// The filtering is `lowOnly=true` on the stock endpoint, not a `.filter()` over a loaded
// array. A shop with 40,000 SKUs would otherwise ship the whole shelf to the browser to
// answer "what is short", and the answer would only ever cover the page that arrived.
//
// "To order" is the one number this screen derives, and it is derived for display only:
// reorder point minus on hand, floored at zero. Both inputs are `numeric(14,3)` strings, so
// the subtraction happens on the parsed values and the result is formatted back to three
// decimals — nothing is stored and nothing is sent.

import { ServerTable, type ServerColumn } from "@/components/shared/server-table";
import { StatusBadge } from "@/components/shared/status-badge";
import { listStock, type StockRow } from "@/lib/api/inventory";
import { formatQuantityString } from "@/lib/utils";

type Row = StockRow & { id: string };

const columns: ServerColumn<Row>[] = [
  { key: "name", header: "Product", cell: (r) => <span className="font-medium">{r.name}</span> },
  { key: "sku", header: "SKU", cell: (r) => <span className="font-mono text-xs">{r.sku}</span> },
  {
    key: "onHand",
    header: "On hand",
    align: "right",
    cell: (r) => <span className="font-medium tabular-nums">{formatQuantityString(r.onHand)}</span>,
  },
  {
    key: "reorder",
    header: "Reorder at",
    align: "right",
    cell: (r) => <span className="tabular-nums text-muted-foreground">{formatQuantityString(r.reorderPoint)}</span>,
  },
  {
    key: "toOrder",
    header: "To order",
    align: "right",
    cell: (r) => {
      const shortfall = Math.max(0, Number(r.reorderPoint) - Number(r.onHand));
      return <span className="tabular-nums">{formatQuantityString(shortfall.toFixed(3))}</span>;
    },
  },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  return (
    <ServerTable<Row>
      title="Low Stock"
      description="Items at or below their reorder point at this branch."
      searchPlaceholder="Search product or SKU…"
      columns={columns}
      filters={{ lowOnly: "true" }}
      fetcher={async ({ cursor, limit, q }) => {
        const page = await listStock({ cursor, limit, q, lowOnly: true });
        return { ...page, rows: page.rows.map((row) => ({ ...row, id: row.productId })) };
      }}
    />
  );
}
