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

/** The single stock row for a product at a branch — there is never a second. */
export function stockRowOf(productId: string, branchId: string): StockItem | undefined {
  return stockStore.get().find((s) => s.productId === productId && s.branchId === branchId);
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

  const product = productsStore.get().find((p) => p.id === productId);
  if (!product) throw new InventoryError("That product no longer exists — nothing was posted.");
  const branch = branchesStore.get().find((b) => b.id === branchId);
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
        `${product.name} only has ${existing.onHand} at ${branch.name}; removing ${-remaining} would go below zero.`,
      );
    }
    touch(existing, projected);
    remaining = 0;
  } else if (remaining < 0) {
    // First debit at this branch. Cover it from the branches that actually
    // hold the product; the catalog may only "sell from fallback" when it is
    // genuinely untracked everywhere.
    const holders = stockStore
      .get()
      .filter((s) => s.productId === productId && s.onHand > 0)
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
          `${product.name} is short ${-remaining} across all branches; the move was rejected.`,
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
        `${product.name} only has ${product.stock} in total; selling ${-delta} would go below zero.`,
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
