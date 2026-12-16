"use client";

// The stock movement ledger, newest first.
//
// WHY THERE IS NO SEARCH BOX
//   The endpoint filters by `productId` — a uuid — and by type and date. It has no free-text
//   parameter, because a partial match over product names would have to join `products` on
//   every page of a five-million-row table to answer a box the operator types in. So the box is
//   absent rather than present-and-broken, and the type filter below is a parameter the index
//   can actually use. A name search belongs on the product's own movement history.
//
// WHY `quantity` IS RENDERED WITH ITS OWN SIGN
//   The ledger stores signed base units: positive in, negative out. Adding a sign here would
//   double-count it — a return of −2 shown as "+−2" is how a reader stops trusting the column.

import * as React from "react";
import { ServerTable, type ServerColumn } from "@/components/shared/server-table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { listMovements, type MovementRow, type MovementType } from "@/lib/api/inventory";
import { cn, formatQuantityString } from "@/lib/utils";

const TYPE_OPTIONS: { value: string; label: string }[] = [
  { value: "all", label: "All types" },
  { value: "sale", label: "Sale" },
  { value: "purchase", label: "Purchase" },
  { value: "adjustment", label: "Adjustment" },
  { value: "transfer_in", label: "Transfer in" },
  { value: "transfer_out", label: "Transfer out" },
  { value: "return", label: "Return" },
  { value: "opening", label: "Opening" },
  { value: "count", label: "Count variance" },
  { value: "production_in", label: "Production in" },
  { value: "production_out", label: "Production out" },
];

const columns: ServerColumn<MovementRow>[] = [
  {
    key: "at",
    header: "When",
    cell: (r) =>
      new Date(r.occurredAt).toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }),
  },
  {
    key: "type",
    header: "Type",
    cell: (r) => <span className="capitalize">{r.type.replace(/_/g, " ")}</span>,
  },
  {
    key: "product",
    header: "Product",
    cell: (r) => <span className="max-w-[220px] truncate font-medium">{r.productName}</span>,
  },
  {
    key: "qty",
    header: "Qty",
    align: "right",
    cell: (r) => (
      <span
        className={cn(
          "font-medium tabular-nums",
          Number(r.quantity) < 0 ? "text-red-600 dark:text-red-400" : "text-emerald-600 dark:text-emerald-400",
        )}
      >
        {formatQuantityString(r.quantity)}
      </span>
    ),
  },
  {
    key: "ref",
    header: "Reference",
    cell: (r) => <span className="font-mono text-xs">{r.reference ?? "—"}</span>,
  },
  {
    key: "staff",
    header: "By",
    cell: (r) => r.staffName ?? "—",
  },
];

export default function Page() {
  const [type, setType] = React.useState("all");

  return (
    <ServerTable<MovementRow>
      title="Movements"
      description="Every stock change at this branch, newest first."
      // No free-text search: the endpoint filters by product id, type and date.
      searchable={false}
      columns={columns}
      filters={type === "all" ? undefined : { type }}
      fetcher={({ cursor, limit, filters }) =>
        listMovements({ cursor, limit, type: filters?.type as MovementType | undefined })
      }
      toolbarExtra={
        <Select
          items={TYPE_OPTIONS}
          value={type}
          onValueChange={(value) => setType(String(value))}
        >
          <SelectTrigger size="sm" className="w-36 rounded-lg" aria-label="Movement type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TYPE_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    />
  );
}
