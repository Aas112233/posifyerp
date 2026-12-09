"use client";

// Every read the POS screens make, in one place, all of them bounded.
//
// The rule this file exists to enforce: no screen ever holds a table. A shop two
// years old has millions of receipts, sales and audit entries; a component that
// maps over all of them is not slow, it is broken. Each function below returns at
// most `limit` rows and stops scanning as soon as it has them.
//
// The implementations walk the store backwards because these tables are
// append-only, which is the same shape as an index scan on
// `(created_at DESC, id DESC)`. Where that assumption could be wrong the scan is
// windowed instead of unbounded, so a bad row can cost a page, never the app.
//
// When the API lands, each function here becomes one query. The signatures — a
// cursor in, a page out — do not change.

import { sessionsOf } from "@/lib/data/pos";
import { barcodesOf } from "@/lib/data/product-search";
import type {
  PosAuditEvent,
  PosTerminal,
  PrintDocument,
  Product,
  Register,
  Sale,
  StockItem,
} from "@/types";
import {
  PAGE,
  SCAN_WINDOW,
  encodeCursor,
  isAfterCursor,
  decodeCursor,
  memoBy,
  type Cursor,
  type Page,
} from "@/lib/data/paging";

// ---- Catalog ---------------------------------------------------------------

type Haystack = { product: Product; hay: string };

/**
 * Lowercased search text, built once per catalog version. Without it every
 * keystroke re-lowercases a handful of fields per product; with it the scan is a
 * string compare. Every barcode counts, including a unit's extra codes — a label
 * on the shelf has to ring the same bell at the till as the one on the box.
 * In SQL this is a trigram index on (name, sku) plus a barcode lookup table.
 */
function haystacksOf(catalog: Product[]): Haystack[] {
  return memoBy("catalog.hay", catalog, () =>
    catalog
      .filter((p) => p.status === "active" && p.saleable !== false)
      .map((p) => ({
        product: p,
        hay: `${p.name}\n${p.sku}\n${barcodesOf(p).join("\n")}`.toLowerCase(),
      })),
  );
}

/**
 * A screenful of matches, never the catalog.
 *
 * There is no cursor here on purpose: a product search is a top-N query, not a
 * list to scroll. If the first screenful does not contain what the cashier
 * wants, they type another character — which is faster than paging and is what
 * `hasMore` tells the UI to say.
 */
export function searchCatalog(
  catalog: Product[],
  input: { query: string; category: string; limit?: number },
): { rows: Product[]; hasMore: boolean } {
  const limit = input.limit ?? PAGE.catalog;
  const term = input.query.trim().toLowerCase();
  const rows: Product[] = [];

  for (const entry of haystacksOf(catalog)) {
    if (input.category !== "All" && entry.product.categoryName !== input.category) continue;
    if (term && !entry.hay.includes(term)) continue;
    rows.push(entry.product);
    if (rows.length > limit) break;
  }

  return { rows: rows.slice(0, limit), hasMore: rows.length > limit };
}

/** Category chips, derived once per catalog version instead of per keystroke. */
export function catalogCategories(catalog: Product[]): string[] {
  return memoBy("catalog.categories", catalog, () => {
    const names = new Set<string>();
    for (const p of catalog) {
      if (p.status === "active" && p.saleable !== false) names.add(p.categoryName);
    }
    return ["All", ...names];
  });
}

/** One product by id — a primary-key lookup, not a scan, once the index is warm. */
export function productById(catalog: Product[], id: string): Product | undefined {
  return memoBy("catalog.byId", catalog, () => new Map(catalog.map((p) => [p.id, p]))).get(id);
}

// ---- Stock -----------------------------------------------------------------

/**
 * `branchId → productId → on-hand`, built once per stock version. The counter
 * needs one number per visible card; without this it would scan every stock row
 * for every card on every render.
 */
export function stockIndex(rows: StockItem[]): Map<string, Map<string, number>> {
  return memoBy("stock.byBranch", rows, () => {
    const out = new Map<string, Map<string, number>>();
    for (const row of rows) {
      let branch = out.get(row.branchId);
      if (!branch) {
        branch = new Map();
        out.set(row.branchId, branch);
      }
      branch.set(row.productId, row.onHand);
    }
    return out;
  });
}

/**
 * What this counter may sell. Falls back to the product's total when the branch
 * has no stock row yet, so a catalog that was never received into this warehouse
 * still sells.
 */
export function onHandAt(
  rows: StockItem[],
  branchId: string | undefined,
  product: Product | undefined,
): number {
  if (!product) return 0;
  const atBranch = branchId ? stockIndex(rows).get(branchId)?.get(product.id) : undefined;
  return atBranch ?? product.stock;
}

// ---- Receipts --------------------------------------------------------------

/**
 * One page of a counter's receipts, newest first. Walks backwards and stops at
 * `limit + 1`, so the cost is the page size plus the rows belonging to other
 * tills in between — not the archive.
 */
export function receiptsFor(
  documents: PrintDocument[],
  terminalId: string,
  cursor: Cursor,
  limit = PAGE.receipts,
): Page<PrintDocument> {
  const after = decodeCursor(cursor);
  const rows: PrintDocument[] = [];
  let scanned = 0;

  for (let i = documents.length - 1; i >= 0 && scanned < SCAN_WINDOW; i -= 1) {
    const doc = documents[i];
    scanned += 1;
    if (doc.terminalId !== terminalId) continue;
    if (after && !isAfterCursor({ at: doc.at, id: doc.id }, after)) continue;
    rows.push(doc);
    if (rows.length > limit) break;
  }

  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    rows: page,
    nextCursor: hasMore && last ? encodeCursor(last.at, last.id) : null,
  };
}

// ---- Shifts ----------------------------------------------------------------

/**
 * The last few shifts of one counter. A shop runs a few thousand shifts in two
 * years, not millions, so this is a filtered sort rather than a keyset scan —
 * memoised on the register list so it happens once per write, not per render.
 */
export function shiftsFor(registers: Register[], terminal: PosTerminal, limit = PAGE.shifts): Register[] {
  return memoBy(`shifts:${terminal.id}:${limit}`, registers, () =>
    sessionsOf(terminal, registers).slice(0, limit),
  );
}

/**
 * The drawer a screen should show right now: the open one, or the last one
 * closed. Memoised because the counter and the setup table both ask for it on
 * every render, and each answer otherwise sorts every shift the shop has ever
 * run.
 */
export function currentShiftFor(registers: Register[], terminal: PosTerminal): Register | undefined {
  return memoBy(`shift.current:${terminal.id}`, registers, () => {
    const all = sessionsOf(terminal, registers);
    return all.find((r) => r.status === "open") ?? all[0];
  });
}

/** The open drawer only — what decides whether the till may take money. */
export function openShiftFor(registers: Register[], terminal: PosTerminal): Register | undefined {
  return memoBy(`shift.open:${terminal.id}`, registers, () =>
    sessionsOf(terminal, registers).find((r) => r.status === "open"),
  );
}

/** The drawer the previous shift closed, for the "last time" line at close. */
export function lastShiftFor(registers: Register[], terminal: PosTerminal): Register | undefined {
  return memoBy(`shift.last:${terminal.id}`, registers, () => sessionsOf(terminal, registers)[0]);
}

// ---- Audit -----------------------------------------------------------------

/** One page of a counter's log, newest first. Same shape as receipts. */
export function auditPage(
  events: PosAuditEvent[],
  terminalId: string,
  cursor: Cursor,
  limit = PAGE.audit,
): Page<PosAuditEvent> {
  const after = decodeCursor(cursor);
  const rows: PosAuditEvent[] = [];
  let scanned = 0;

  for (let i = events.length - 1; i >= 0 && scanned < SCAN_WINDOW; i -= 1) {
    const event = events[i];
    scanned += 1;
    if (event.terminalId !== terminalId) continue;
    if (after && !isAfterCursor({ at: event.at, id: event.id }, after)) continue;
    rows.push(event);
    if (rows.length > limit) break;
  }

  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    rows: page,
    nextCursor: hasMore && last ? encodeCursor(last.at, last.id) : null,
  };
}

// ---- Sales a void can pick from --------------------------------------------

/**
 * Today's completed sales at one counter, newest first.
 *
 * Read during render, so the clock is not touched while prerendering. The scan
 * is windowed: a counter that has taken ten thousand sales today still returns
 * its latest page, and a counter that has taken none costs one bounded walk.
 */
export function salesTodayFor(sales: Sale[], terminalId: string, limit = PAGE.voidableSales): Sale[] {
  if (typeof window === "undefined") return [];
  const today = new Date().toDateString();
  const rows: Sale[] = [];
  let scanned = 0;

  for (let i = sales.length - 1; i >= 0 && scanned < SCAN_WINDOW; i -= 1) {
    const sale = sales[i];
    scanned += 1;
    if (sale.terminalId !== terminalId) continue;
    if (new Date(sale.at).toDateString() !== today) continue;
    rows.push(sale);
    if (rows.length === limit) break;
  }

  return rows;
}
