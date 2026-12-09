"use client";

// The tax report, grouped by the shared VAT types instead of bare percentages.
//
// Each document carries the VAT type it was issued under (vatTypeId + the
// captured rate), so the grouping needs no join back to the master and cannot
// be rewritten by a later rate change. Documents older than the master — or
// from the return flows, which refund value without restating tax by type —
// fall into an explicit "unclassified" bucket per captured rate; the report
// never guesses which type a legacy number belonged to.
//
// Cost is a window, not a table: the scan stops after SCAN_LIMIT rows per
// store and the result flags itself truncated. Server-side the same function
// becomes `WHERE at BETWEEN :from AND :to` on the document date index (and,
// once volume demands it, a vat_daily rollup read instead of the documents).

import {
  purchaseInvoicesStore,
  purchaseReturnsStore,
  returnsStore,
  salesStore,
} from "@/lib/data/collections";
import { vatById } from "@/lib/data/vat";
import type { PurchaseInvoice, PurchaseOrder, Sale } from "@/types";

export type VatReportGroup = {
  key: string;
  name: string;
  /** The percentage the group's documents carried. */
  rate: number;
  docs: number;
  /** Taxable value (subtotal where the document kept one, else total − tax). */
  net: number;
  tax: number;
  /** True when the documents carried a rate but no type id. */
  unclassified: boolean;
};

export type TaxReport = {
  from: string;
  to: string;
  collected: VatReportGroup[];
  paid: VatReportGroup[];
  totals: { collected: number; paid: number; payable: number };
  /** Refunds that moved money in the window but carry no per-type VAT. */
  reversals: {
    saleDocs: number;
    saleRefunded: number;
    purchaseDocs: number;
    purchaseCredited: number;
  };
  truncated: boolean;
};

const SCAN_LIMIT = 5000;

const round2 = (v: number) => Math.round(v * 100) / 100;

type TaxBearingDoc = {
  at?: string;
  total: number;
  subtotal?: number;
  tax?: number;
  taxRate?: number;
  vatTypeId?: string;
  vatType?: string;
};

/**
 * One bucket key per (type, rate): the same type edited to a new rate splits —
 * correctly, because each document keeps the rate it was printed with.
 */
function bucketOf(doc: TaxBearingDoc): { key: string; rate: number } {
  const rate = Number(doc.taxRate ?? 0);
  if (doc.vatTypeId) return { key: `vat:${doc.vatTypeId}:${rate}`, rate };
  return { key: `legacy:${rate}`, rate };
}

function groupLabel(key: string, rate: number, name: string | undefined): { label: string; unclassified: boolean } {
  if (key.startsWith("vat:")) {
    const vat = vatById(key.split(":")[1]);
    return { label: vat?.name ?? name ?? "Retired type", unclassified: false };
  }
  return { label: `${rate}% — no type recorded`, unclassified: true };
}

function accumulate(groups: Map<string, VatReportGroup>, doc: TaxBearingDoc) {
  const { key, rate } = bucketOf(doc);
  const tax = round2(Number(doc.tax ?? 0));
  const net = round2(Number(doc.subtotal ?? Number(doc.total ?? 0) - tax));
  const g = groups.get(key);
  if (g) {
    g.docs += 1;
    g.net = round2(g.net + net);
    g.tax = round2(g.tax + tax);
    return;
  }
  const { label, unclassified } = groupLabel(key, rate, doc.vatType);
  groups.set(key, { key, name: label, rate, docs: 1, net, tax, unclassified });
}

/** The four ledgers the report reads. Passed by the screen so its store
 *  subscriptions are what recomputes the figures; defaults keep the function
 *  usable on its own. */
export type TaxReportRows = {
  sales: Sale[];
  invoices: PurchaseInvoice[];
  saleReturns: Sale[];
  purchaseReturns: PurchaseOrder[];
};

export function taxReport(from: string, to: string, rows?: Partial<TaxReportRows>): TaxReport {
  const saleRows = rows?.sales ?? salesStore.get();
  const invoiceRows = rows?.invoices ?? purchaseInvoicesStore.get();
  const saleReturnRows = rows?.saleReturns ?? returnsStore.get();
  const purchaseReturnRows = rows?.purchaseReturns ?? purchaseReturnsStore.get();
  const day = (at?: string) => (at ?? "").slice(0, 10);
  const inWindow = (at?: string) => {
    const d = day(at);
    return d !== "" && d >= from && d <= to;
  };

  let truncated = false;
  const collected = new Map<string, VatReportGroup>();
  const paid = new Map<string, VatReportGroup>();
  const reversals = { saleDocs: 0, saleRefunded: 0, purchaseDocs: 0, purchaseCredited: 0 };

  // Sale side: invoices and till receipts that charged VAT. Voided and fully
  // returned sales are excluded here and their money appears under reversals,
  // so one number is counted in exactly one place.
  let scanned = 0;
  for (const s of saleRows) {
    if (++scanned > SCAN_LIMIT) {
      truncated = true;
      break;
    }
    if (!inWindow(s.at) || s.status === "voided" || s.status === "returned" || s.originalReceiptNo) continue;
    accumulate(collected, s);
  }

  scanned = 0;
  for (const p of invoiceRows) {
    if (++scanned > SCAN_LIMIT) {
      truncated = true;
      break;
    }
    if (!inWindow(p.at)) continue;
    accumulate(paid, p);
  }

  // Refunds in the window. Only real return documents count (a row earns the
  // label by carrying the receipt it reverses).
  scanned = 0;
  for (const r of saleReturnRows) {
    if (++scanned > SCAN_LIMIT) {
      truncated = true;
      break;
    }
    if (r.originalReceiptNo && inWindow(r.at)) {
      reversals.saleDocs += 1;
      reversals.saleRefunded = round2(reversals.saleRefunded + Number(r.total ?? 0));
    }
  }
  scanned = 0;
  for (const r of purchaseReturnRows) {
    if (++scanned > SCAN_LIMIT) {
      truncated = true;
      break;
    }
    if (r.returnMode && day(r.at) >= from && day(r.at) <= to) {
      reversals.purchaseDocs += 1;
      reversals.purchaseCredited = round2(reversals.purchaseCredited + Number(r.total ?? 0));
    }
  }

  const sum = (groups: Map<string, VatReportGroup>) =>
    round2([...groups.values()].reduce((s, g) => s + g.tax, 0));
  const collectedTax = sum(collected);
  const paidTax = sum(paid);

  const sortGroups = (m: Map<string, VatReportGroup>) =>
    [...m.values()].sort((a, b) => b.tax - a.tax || a.name.localeCompare(b.name));

  return {
    from,
    to,
    collected: sortGroups(collected),
    paid: sortGroups(paid),
    totals: { collected: collectedTax, paid: paidTax, payable: round2(collectedTax - paidTax) },
    reversals,
    truncated,
  };
}
