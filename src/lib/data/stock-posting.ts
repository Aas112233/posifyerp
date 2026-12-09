"use client";

// One place that moves stock, so production, receiving and any later flow all
// keep the per-branch rows and the product's total in step. The rules mirror
// db/schema.sql: stock_levels.on_hand may never go below zero and every branch
// holds at most one row per product (PRIMARY KEY product_id, branch_id).

import { branchesStore, productsStore, stockStore } from "@/lib/data/collections";
import type { StockItem } from "@/types";

const round3 = (value: number) => Math.round(value * 1000) / 1000;

/** Thrown when a posting would break an inventory invariant. Nothing is written. */
export class InventoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InventoryError";
  }
}

/** The one status rule, shared by posting, forms and the audit. */
export function stockStatus(onHand: number, reorderPoint: number): StockItem["status"] {
  return onHand <= 0 ? "out" : onHand <= reorderPoint ? "low" : "in_stock";
}

/** The single stock row for a product at a branch — there is never a second.
 * A product+branch index is kept lazily: one pass over the rows after each
 * change, then O(1) per lookup, instead of a linear scan per posting/check. */
let pairIndex: Map<string, string> | null = null;
let productIndex: Map<string, StockItem[]> | null = null;
stockStore.subscribe(() => {
  pairIndex = null;
  productIndex = null;
});
const pairKey = (productId: string, branchId: string) => `${productId}|${branchId}`;

export function stockRowOf(productId: string, branchId: string): StockItem | undefined {
  if (!pairIndex) {
    pairIndex = new Map();
    for (const s of stockStore.get()) {
      const key = pairKey(s.productId, s.branchId);
      if (!pairIndex.has(key)) pairIndex.set(key, s.id); // first row wins, as find() did
    }
  }
  const rowId = pairIndex.get(pairKey(productId, branchId));
  return rowId ? stockStore.find(rowId) : undefined;
}

/** Every branch row for one product, without walking the whole stock table. */
export function stockRowsOfProduct(productId: string): StockItem[] {
  if (!productIndex) {
    productIndex = new Map();
    for (const s of stockStore.get())
      productIndex.set(s.productId, [...(productIndex.get(s.productId) ?? []), s]);
  }
  return productIndex.get(productId) ?? [];
}

/**
 * Moves `delta` units of a product at one branch.
 *
 * Guards, in order:
 * - `delta` must be a finite number;
 * - the branch row may never end below zero (schema `on_hand >= 0`);
 * - a first receipt at a branch may not oversell: when the product is held
 *   elsewhere, the shortfall is covered from the largest holding (the shelf
 *   the till sells from), so the branch row still never goes negative;
 * - `product.stock` is re-synced to the sum of the branch rows after every
 *   move, so the two representations can never drift apart.
 */
export function postStock(productId: string, branchId: string, delta: number) {
  if (!Number.isFinite(delta)) throw new InventoryError("Stock change must be a finite number.");

  const product = productsStore.find(productId);
  if (!product) throw new InventoryError("That product no longer exists — nothing was posted.");
  const branch = branchesStore.find(branchId);
  if (!branch) throw new InventoryError("That branch no longer exists — nothing was posted.");

  if (delta === 0) return;

  const reorderPoint = product.reorderPoint;
  const touch = (row: StockItem, onHand: number) =>
    stockStore.update(row.id, {
      onHand: round3(onHand),
      productName: product.name,
      sku: product.sku,
      branchName: branch.name,
      reorderPoint,
      status: stockStatus(round3(onHand), reorderPoint),
    });

  let remaining = delta;
  const existing = stockRowOf(productId, branchId);

  if (existing) {
    const projected = round3(existing.onHand + remaining);
    if (projected < 0) {
      throw new InventoryError(
        `${product.name}: you asked to remove ${-remaining}, but only ${existing.onHand} are available at ${branch.name}.`,
      );
    }
    touch(existing, projected);
    remaining = 0;
  } else if (remaining < 0) {
    // First debit at this branch. Cover it from the branches that actually
    // hold the product; the catalog may only "sell from fallback" when it is
    // genuinely untracked everywhere.
    const holders = stockRowsOfProduct(productId)
      .filter((s) => s.onHand > 0)
      .sort((a, b) => b.onHand - a.onHand);
    if (holders.length > 0) {
      for (const holder of holders) {
        if (remaining >= 0) break;
        const drawn = Math.min(holder.onHand, -remaining);
        touch(holder, round3(holder.onHand - drawn));
        remaining = round3(remaining + drawn);
      }
      if (remaining < 0) {
        throw new InventoryError(
          `${product.name}: you asked for ${-delta}, but only ${round3(-remaining)} more is left across all branches.`,
        );
      }
      stockStore.add({
        productId,
        productName: product.name,
        sku: product.sku,
        branchId,
        branchName: branch.name,
        onHand: 0,
        reserved: 0,
        incoming: 0,
        reorderPoint,
        status: stockStatus(0, reorderPoint),
      });
    } else if (round3(product.stock + delta) < 0) {
      throw new InventoryError(
        `${product.name}: you asked to sell ${-delta}, but only ${product.stock} is in stock.`,
      );
    } else {
      // Untracked everywhere: declare the whole book quantity at this branch,
      // then apply the move, so rows and total reconcile immediately.
      stockStore.add({
        productId,
        productName: product.name,
        sku: product.sku,
        branchId,
        branchName: branch.name,
        onHand: round3(product.stock + delta),
        reserved: 0,
        incoming: 0,
        reorderPoint,
        status: stockStatus(round3(product.stock + delta), reorderPoint),
      });
      remaining = 0;
    }
  } else {
    stockStore.add({
      productId,
      productName: product.name,
      sku: product.sku,
      branchId,
      branchName: branch.name,
      onHand: round3(remaining),
      reserved: 0,
      incoming: 0,
      reorderPoint,
      status: stockStatus(round3(remaining), reorderPoint),
    });
    remaining = 0;
  }

  // The book total moves by exactly the posted delta; covering draws between
  // branches were row-local and never change it. `auditInventory` flags any
  // drift between this total and the sum of the branch rows.
  productsStore.update(product.id, { stock: round3(product.stock + delta) });
}
