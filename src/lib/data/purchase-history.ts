"use client";

// Purchase price history, per product, across every supplier.
//
// The source of truth is the lines the invoices already carry: a purchase
// invoice stores its own items at save time, so what a supplier charged last
// month is on that document, not in a side table that can drift.
//
// The reads obey the scale rule:
//
//   - `lastPurchaseOf` builds one productId → latest map per store version and
//     is O(1) per lookup. In SQL this is an index on (product_id, issued_at DESC).
//   - `purchaseHistoryFor` builds a product's full sorted history once, then
//     period windows and limits are cheap slices. In SQL it is one query:
//     WHERE product_id = $1 AND issued_at >= now() - interval ORDER BY issued_at
//     DESC LIMIT 50.
//
// Neither ever scans the archive per keystroke or per row.

import { purchaseInvoicesStore } from "@/lib/data/collections";
import { memoBy } from "@/lib/data/paging";
import type { PurchaseHistoryRow } from "@/types";

/**
 * One product's full purchase history, newest first, each row carrying its
 * change against the purchase before it. Built once per store version per
 * product that is actually opened — a dialog is one product's query, not the
 * archive.
 */
function historyOf(productId: string): PurchaseHistoryRow[] {
  const invoices = purchaseInvoicesStore.get();
  return memoBy(`purchase.history:${productId}`, invoices, () => {
    const found: PurchaseHistoryRow[] = [];
    for (const invoice of invoices) {
      for (const line of invoice.items ?? []) {
        if (line.productId !== productId) continue;
        found.push({
          at: invoice.at,
          supplierName: invoice.supplierName,
          invoiceNo: invoice.invoiceNo,
          quantity: line.quantity,
          unitCost: line.unitCost,
        });
      }
    }
    found.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    found.forEach((row, i) => {
      const previous = found[i + 1];
      row.changePct =
        previous && previous.unitCost > 0
          ? Math.round(((row.unitCost - previous.unitCost) / previous.unitCost) * 1000) / 10
          : undefined;
    });
    return found;
  });
}

/** What this product was last bought for, and from whom. Undefined when never purchased. */
export function lastPurchaseOf(productId?: string): PurchaseHistoryRow | undefined {
  if (!productId) return undefined;
  return historyOf(productId)[0];
}

/** How many past purchases a product has — a cheap length on the cached history. */
export function purchaseHistoryCount(productId?: string): number {
  if (!productId) return 0;
  return historyOf(productId).length;
}

/**
 * The product's purchases inside a period, newest first. `days` is the window
 * the user picked; 0 means everything. Capped so a supplier who invoices daily
 * cannot open a ten-thousand-row dialog.
 */
export function purchaseHistoryFor(productId: string, days: number, limit = 50): PurchaseHistoryRow[] {
  const all = historyOf(productId);
  if (days <= 0) return all.slice(0, limit);
  const cutoff = Date.now() - days * 86400_000;
  const rows: PurchaseHistoryRow[] = [];
  for (const row of all) {
    if (new Date(row.at).getTime() < cutoff) break;
    rows.push(row);
    if (rows.length === limit) break;
  }
  return rows;
}
