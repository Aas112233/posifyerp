"use client";

// Purchasing is where stock actually arrives.
//
// The purchase ORDER is a record of what was asked for: it moves nothing. The
// purchase INVOICE is the goods received — in this shop the supplier's invoice
// and the delivery are one document — so creating it is the one act that posts
// to the shelf. Everything here follows from that:
//
// - every line is validated and converted to base units BEFORE the first write,
//   so a rejected invoice leaves no number consumed and no stock moved;
// - the invoice stores what the paper says (typed quantity, unit price, line
//   total) and the stock ledger stores base units, the same split the rest of
//   the app uses (see lib/data/uom);
// - one movement row per line, referenced by the invoice number, so a unit on
//   the shelf can be traced back to the delivery that brought it;
// - `stockPosted` makes a retry a no-op instead of a second delivery.

import { branchesStore, purchaseInvoicesStore, productsStore } from "@/lib/data/collections";
import { InventoryError, postStock } from "@/lib/data/stock-posting";
import { recordMovement } from "@/lib/data/inventory";
import { nextDocumentRef } from "@/lib/data/documents";
import { formatQty, toBase, unitSnapshot, type UnitSnapshot } from "@/lib/data/uom";
import type { PurchaseInvoice } from "@/types";

/**
 * Invoice numbers already received. Rebuilt on change, so the duplicate check
 * is O(1) instead of a scan of every invoice the shop has ever entered.
 */
let receivedIndex: Set<string> | null = null;
purchaseInvoicesStore.subscribe(() => {
  receivedIndex = null;
});
function receivedNumbers(): Set<string> {
  return (receivedIndex ??= new Set(purchaseInvoicesStore.get().map((row) => row.invoiceNo)));
}

type ReceivedRow = {
  product: { id: string; name: string; sku: string };
  units: UnitSnapshot;
  /** Base units — what the ledger is allowed to see. */
  base: number;
};

/**
 * Store a purchase invoice and move its goods into stock, as one act.
 *
 * `draft` is the invoice as the form built it: money already computed, lines
 * carrying the unit they were typed in. This function is the only thing that
 * may write a purchase invoice, because an invoice that exists without having
 * posted is exactly the state this module prevents.
 */
export function receivePurchaseInvoice(
  draft: Omit<PurchaseInvoice, "id" | "invoiceNo"> & { invoiceNo?: string },
): PurchaseInvoice {
  const branchId = draft.branchId;
  if (!branchId) throw new InventoryError("Pick the warehouse the goods arrived at.");
  const branch = branchesStore.find(branchId);
  if (!branch) throw new InventoryError("That warehouse no longer exists — nothing was received.");

  const items = draft.items ?? [];
  if (items.length === 0)
    throw new InventoryError("This invoice has no line detail, so it cannot move stock. Enter the items and save again.");

  // Validate and convert every line first. A half-received invoice is worse
  // than a rejected one: the shelf would hold goods no document accounts for.
  const rows: ReceivedRow[] = items.map((item) => {
    const product = productsStore.find(item.productId);
    if (!product) throw new InventoryError("A received line points at a product that no longer exists.");
    // The line's own fraction wins; a line saved before units existed reads as
    // base. Snapshotting here means a later carton-size change cannot re-read
    // what this delivery was.
    const units = unitSnapshot(product, item.unitName);
    const base = toBase(item.quantity, item.fraction ?? units.fraction);
    if (!Number.isFinite(base) || base <= 0)
      throw new InventoryError(`${product.name}: the received quantity must be greater than zero.`);
    return {
      product: { id: product.id, name: product.name, sku: product.sku },
      units: { ...units, fraction: item.fraction ?? units.fraction },
      base,
    };
  });

  // The number is issued only once the invoice is known to be receivable, so a
  // rejected save does not burn a reference on a document that never existed.
  const invoiceNo = draft.invoiceNo ?? nextDocumentRef("purchaseInvoice");
  if (receivedNumbers().has(invoiceNo))
    throw new InventoryError(`${invoiceNo} has already been received — nothing was posted twice.`);

  const at = draft.at;
  for (const row of rows) {
    postStock(row.product.id, branch.id, row.base);
    recordMovement({
      at,
      type: "purchase",
      productId: row.product.id,
      branchId: branch.id,
      productName: row.product.name,
      sku: row.product.sku,
      quantity: row.base,
      branchName: branch.name,
      reference: invoiceNo,
      staffName: "Demo Owner",
      note: `Received from ${draft.supplierName} · ${formatQty(row.base, row.units)}`,
    });
  }

  return purchaseInvoicesStore.add({
    ...draft,
    invoiceNo,
    branchId: branch.id,
    branchName: branch.name,
    // The paper keeps the unit it was bought in; the ledger keeps the base.
    items: items.map((item, index) => ({
      ...item,
      fraction: rows[index].units.fraction,
      baseUnitName: rows[index].units.baseUnitName,
    })),
    stockPosted: true,
    postedAt: new Date().toISOString(),
  } as Omit<PurchaseInvoice, "id">);
}
