"use client";

import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import { getActiveCurrency } from "@/lib/utils";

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
  /** A decimal STRING, straight from `numeric(14,2)`. See `money()`. */
  total: string;
  status: string;
};

/**
 * Money for display, without a floating-point step.
 *
 * `formatCurrency(amount: number)` is the app's helper and it is right for anything already
 * held as a number. A receipt total is not: it arrives as an exact decimal string, and
 * `Number("36.10")` on the way to the screen is how a figure that was exact in the database
 * becomes a rounding argument at the counter. So the symbol is taken from the same currency
 * the rest of the app uses and the digits are grouped from the string itself.
 */
function money(value: string) {
  const currency = getActiveCurrency();
  const symbol = new Intl.NumberFormat("en-US", { style: "currency", currency })
    .formatToParts(0)
    .find((part) => part.type === "currency")?.value ?? currency;

  const negative = value.trimStart().startsWith("-");
  const unsigned = negative ? value.trimStart().slice(1) : value.trimStart();
  const [whole, fraction = ""] = unsigned.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${symbol} ${grouped}${fraction ? `.${fraction}` : ""}`;
}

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
    cell: (row) => <span className="font-medium tabular-nums">{money(row.total)}</span>,
    // The string sorts wrong as text ("9.00" after "10.00"), and parsing it to a number for a
    // sort would not touch the amount itself — ordering does not have to be exact money maths.
    sortValue: (row) => Number(row.total),
  },
  { key: "status", header: "Status", align: "right", cell: (row) => <StatusBadge status={row.status} /> },
];

export function SalesTable({ rows, hasMore }: { rows: SaleRowView[]; hasMore: boolean }) {
  return (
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
      emptyMessage="No receipts on this branch yet. Sales appear here as the counter rings them."
    />
  );
}
