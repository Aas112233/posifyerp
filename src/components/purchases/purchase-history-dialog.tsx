"use client";

// Purchase price history for one product, across every supplier.
//
// Opened from the history button beside the "last cost" column on a purchase
// document. The period picker exists because the question changes with the
// window: thirty days says what the market is doing now, ninety says what the
// season did, all of it says who was cheapest when it mattered.
//
// WHAT IT CANNOT DO YET, AND SAYS SO
//   The rows used to come from a client-side query over the demo purchases. Price history is
//   not a stored fact: it is a scan of `purchase_invoice_items` joined to the invoices and
//   suppliers, windowed by date and bounded by product — a report, and AGENTS.md is explicit
//   that reports do not read transactional tables inside a request path without an index to
//   serve them (`purchase_invoice_items` has none yet).
//
//   TODO(backend): `GET /api/v1/purchases/product-history?productId=&since=&limit=` returning
//   `{ at, supplierName, invoiceNo, quantity, unitCost, changePct }` newest first.
//
//   Until that exists this dialog opens, names the product, and states the gap. An empty
//   "no purchases recorded" would be a lie about a shop's own buying, which is the one thing
//   the operator came here to check.

import * as React from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useProductLookup } from "@/lib/api/catalog";
import type { PurchaseHistoryRow } from "@/types";
import { cn, formatCurrency } from "@/lib/utils";

const PERIODS: { days: number; label: string }[] = [
  { days: 30, label: "30 days" },
  { days: 60, label: "60 days" },
  { days: 90, label: "90 days" },
  { days: 0, label: "All time" },
];

const dateOf = (iso: string) =>
  new Date(iso).toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" });

/** A cost going up is paid more; a cost coming down is a win. */
function Change({ pct }: { pct?: number }) {
  if (pct === undefined || pct === 0) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }
  const up = pct > 0;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 text-xs font-medium tabular-nums",
        up ? "text-destructive" : "text-emerald-600 dark:text-emerald-400",
      )}
    >
      {up ? "▲" : "▼"} {Math.abs(pct).toFixed(1)}%
      <span className="sr-only">{up ? "more expensive" : "cheaper"} than the purchase before</span>
    </span>
  );
}

export function PurchaseHistoryDialog({
  productId,
  open,
  onOpenChange,
}: {
  productId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  // The header names the product, so one id-keyed read is worth making when the dialog opens.
  const { find } = useProductLookup();
  const product = productId ? find(productId) : undefined;
  const [days, setDays] = React.useState(30);
  // Always empty until the history endpoint exists — see the TODO in the header. Kept as a
  // typed array so the table and its summary stay written and ready to receive rows.
  const rows: PurchaseHistoryRow[] = React.useMemo(() => [], []);

  const latest = rows[0];
  const lowest = rows.length > 0 ? rows.reduce((min, r) => Math.min(min, r.unitCost), rows[0].unitCost) : undefined;
  const highest = rows.length > 0 ? rows.reduce((max, r) => Math.max(max, r.unitCost), rows[0].unitCost) : undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Purchase price history</DialogTitle>
          <DialogDescription>
            {product ? `${product.name} · ${product.sku}` : "Product"} — every supplier, newest first.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          {/* The window the user picked. Four answers to four different questions. */}
          <div className="grid grid-cols-4 gap-1.5">
            {PERIODS.map((period) => (
              <button
                key={period.days}
                type="button"
                onClick={() => setDays(period.days)}
                className={cn(
                  "rounded-lg border px-3 py-2 text-sm font-medium transition-colors",
                  days === period.days
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-card hover:border-primary/60",
                )}
              >
                {period.label}
              </button>
            ))}
          </div>

          {rows.length > 0 ? (
            <>
              <div className="grid grid-cols-4 gap-3 rounded-lg border bg-muted/40 px-3 py-2.5">
                {(
                  [
                    ["Purchases", String(rows.length)],
                    ["Last cost", formatCurrency(latest?.unitCost ?? 0)],
                    ["Lowest", formatCurrency(lowest ?? 0)],
                    ["Highest", formatCurrency(highest ?? 0)],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label}>
                    <div className="text-xs text-muted-foreground">{label}</div>
                    <div className="mt-0.5 text-sm font-semibold tabular-nums">{value}</div>
                  </div>
                ))}
              </div>

              <div className="max-h-72 overflow-y-auto rounded-lg border">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-card">
                    <tr className="border-b text-left text-[11px] text-muted-foreground">
                      <th className="px-3 py-2 font-medium">Date</th>
                      <th className="px-3 py-2 font-medium">Supplier</th>
                      <th className="px-3 py-2 font-medium">Invoice</th>
                      <th className="px-3 py-2 text-right font-medium">Qty</th>
                      <th className="px-3 py-2 text-right font-medium">Unit cost</th>
                      <th className="px-3 py-2 text-right font-medium">Change</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {rows.map((row: PurchaseHistoryRow) => (
                      <tr key={`${row.invoiceNo}-${row.supplierName}-${row.at}`}>
                        <td className="whitespace-nowrap px-3 py-2 text-xs">{dateOf(row.at)}</td>
                        <td className="max-w-[180px] truncate px-3 py-2 font-medium">{row.supplierName}</td>
                        <td className="px-3 py-2 font-mono text-xs text-muted-foreground">{row.invoiceNo}</td>
                        <td className="px-3 py-2 text-right text-xs tabular-nums">{row.quantity}</td>
                        <td className="px-3 py-2 text-right font-medium tabular-nums">
                          {formatCurrency(row.unitCost)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <Change pct={row.changePct} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-muted-foreground">
                Newest first · the change column reads against the purchase before it, whatever supplier
                wrote it.
              </p>
            </>
          ) : (
            // Honest about the gap rather than empty: an operator who reads "no purchases" after
            // buying this product last week stops trusting every other figure on this screen.
            <p className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
              Purchase price history is not available yet — the report that reads supplier invoices
              line by line has no endpoint. The purchase invoices screen still shows every purchase
              and its lines.
            </p>
          )}
        </div>

        <div className="flex justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
