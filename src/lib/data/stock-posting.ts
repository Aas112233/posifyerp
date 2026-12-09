"use client";

// One place that moves stock, so production, receiving and any later flow all
// keep the per-branch rows and the product's total in step.

import { branchesStore, productsStore, stockStore } from "@/lib/data/collections";

const round3 = (value: number) => Math.round(value * 1000) / 1000;

/** Moves `delta` units of a product at one branch, creating the stock row on first receipt. */
export function postStock(productId: string, branchId: string, delta: number) {
  const product = productsStore.get().find((p) => p.id === productId);
  const reorderPoint = product?.reorderPoint ?? 0;
  const statusFor = (onHand: number) =>
    onHand <= 0 ? ("out" as const) : onHand <= reorderPoint ? ("low" as const) : ("in_stock" as const);

  const existing = stockStore.get().find((s) => s.productId === productId && s.branchId === branchId);
  const onHand = round3((existing?.onHand ?? 0) + delta);
  if (existing) {
    stockStore.update(existing.id, { onHand, status: statusFor(onHand) });
  } else {
    stockStore.add({
      productId,
      productName: product?.name ?? "",
      sku: product?.sku ?? "",
      branchId,
      branchName: branchesStore.get().find((b) => b.id === branchId)?.name ?? "",
      onHand,
      reserved: 0,
      incoming: 0,
      reorderPoint,
      status: statusFor(onHand),
    });
  }

  if (product) productsStore.update(product.id, { stock: round3(product.stock + delta) });
}
