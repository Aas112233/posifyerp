"use client";

// Inventory domain service: the only place the inventory screens write through.
// Every flow (adjust, transfer, count, opening stock) records a movement row in
// the full ledger AND its own screen's list, posts the stock through
// stock-posting, and refuses input that would break an invariant. auditInventory
// then re-checks the live stores so any drift made outside these flows is
// visible instead of silent.

import {
  adjustmentsStore,
  branchesStore,
  countsStore,
  movementsStore,
  openingStore,
  productsStore,
  stockStore,
  transfersStore,
} from "@/lib/data/collections";
import { InventoryError, postStock, stockRowOf, stockStatus } from "@/lib/data/stock-posting";
import type { StockItem, StockMovement } from "@/types";

export { InventoryError };

const round3 = (value: number) => Math.round(value * 1000) / 1000;

function requireProduct(productId: string) {
  const product = productsStore.get().find((p) => p.id === productId);
  if (!product) throw new InventoryError("Pick a product that exists in the catalog.");
  return product;
}

function requireBranch(branchId: string) {
  const branch = branchesStore.get().find((b) => b.id === branchId);
  if (!branch) throw new InventoryError("Pick a branch that exists.");
  return branch;
}

/** Next unique reference for a screen, counted over every movement with the prefix. */
function nextRef(prefix: string, start: number) {
  const used = movementsStore
    .get()
    .map((m) => m.reference)
    .filter((r) => r.startsWith(`${prefix}-`));
  let n = start;
  while (used.some((r) => r === `${prefix}-${n}` || r.startsWith(`${prefix}-${n} ·`))) n += 1;
  return `${prefix}-${n}`;
}

/**
 * Write one movement to the full audit trail and to the screen that owns its
 * type, so the Movements page can never miss a change the tables already show.
 */
function recordMovement(movement: Omit<StockMovement, "id">): StockMovement {
  const row = movementsStore.add({ ...movement }) as StockMovement;
  if (movement.type === "adjustment") adjustmentsStore.add({ ...movement, id: `adj-${row.id}` });
  if (movement.type === "transfer_in" || movement.type === "transfer_out")
    transfersStore.add({ ...movement, id: `trf-${row.id}` });
  return row;
}

/** On hand at one branch. No row means the branch has none recorded. */
export function availableAt(productId: string, branchId: string): number {
  return stockRowOf(productId, branchId)?.onHand ?? 0;
}

// ---- Stock out / in flows ----------------------------------------------------

/** Correct the book quantity for one product at one branch, with a reason. */
export function applyAdjustment(input: {
  productId: string;
  branchId: string;
  quantity: number;
  reason: string;
  staffName?: string;
}): StockMovement {
  if (!Number.isFinite(input.quantity) || input.quantity === 0)
    throw new InventoryError("Quantity change must be a non-zero number.");
  if (!input.reason || input.reason.trim().length < 2)
    throw new InventoryError("A reason is required for every adjustment.");
  const product = requireProduct(input.productId);
  const branch = requireBranch(input.branchId);

  const row = stockRowOf(input.productId, input.branchId);
  if (!row && input.quantity < 0)
    throw new InventoryError(`${product.name} has no stock at ${branch.name} to remove.`);
  if (row && round3(row.onHand + input.quantity) < 0)
    throw new InventoryError(
      `${product.name} only has ${row.onHand} at ${branch.name}; removing ${-input.quantity} would go below zero.`,
    );

  const reference = nextRef("ADJ", 2100);
  postStock(input.productId, input.branchId, input.quantity);
  return recordMovement({
    at: new Date().toISOString(),
    type: "adjustment",
    productId: input.productId,
    branchId: input.branchId,
    productName: product.name,
    sku: product.sku,
    quantity: input.quantity,
    branchName: branch.name,
    reference,
    staffName: input.staffName ?? "Demo Owner",
    note: input.reason.trim(),
  });
}

/**
 * Move stock between branches. One reference covers both halves: the out row
 * at the origin and the matching in row at the destination are recorded and
 * posted together, so a transfer can never leave the system with one leg only.
 */
export function applyTransfer(input: {
  productId: string;
  fromBranchId: string;
  toBranchId: string;
  quantity: number;
  staffName?: string;
}): { out: StockMovement; in: StockMovement } {
  if (!Number.isFinite(input.quantity) || input.quantity <= 0)
    throw new InventoryError("Transfer quantity must be a positive number.");
  if (input.fromBranchId === input.toBranchId)
    throw new InventoryError("Origin and destination must be different branches.");
  const product = requireProduct(input.productId);
  const from = requireBranch(input.fromBranchId);
  const to = requireBranch(input.toBranchId);

  const available = availableAt(input.productId, input.fromBranchId);
  if (available < input.quantity)
    throw new InventoryError(
      `${from.name} holds only ${available} of ${product.name}; cannot send ${input.quantity}.`,
    );

  const reference = nextRef("TRF", 1400);
  const staffName = input.staffName ?? "Demo Owner";
  const at = new Date().toISOString();

  postStock(input.productId, input.fromBranchId, -input.quantity);
  const out = recordMovement({
    at,
    type: "transfer_out",
    productId: input.productId,
    branchId: input.fromBranchId,
    productName: product.name,
    sku: product.sku,
    quantity: -input.quantity,
    branchName: `${from.name} → ${to.name}`,
    reference,
    staffName,
    note: `Sent from ${from.name} to ${to.name}`,
  });

  postStock(input.productId, input.toBranchId, input.quantity);
  const inRow = recordMovement({
    at,
    type: "transfer_in",
    productId: input.productId,
    branchId: input.toBranchId,
    productName: product.name,
    sku: product.sku,
    quantity: input.quantity,
    branchName: `${from.name} → ${to.name}`,
    reference,
    staffName,
    note: `Received at ${to.name} from ${from.name}`,
  });

  return { out, in: inRow };
}

// ---- Counts and opening stock -------------------------------------------------

const countId = (productId: string, branchId: string) => `cnt-${productId}-${branchId}`;
const openingId = (productId: string, branchId: string) => `op-${productId}-${branchId}`;

/**
 * Record a physical count. One count row per product+branch (a re-count
 * replaces the previous entry). When shelf and book disagree, the variance is
 * posted as a linked adjustment so the books end where the shelf is — and the
 * movement row keeps the correction auditable.
 */
export function applyCount(input: {
  productId: string;
  branchId: string;
  counted: number;
  staffName?: string;
}): { row: StockItem; variance: number } {
  if (!Number.isFinite(input.counted) || input.counted < 0)
    throw new InventoryError("Counted quantity must be zero or more.");
  const product = requireProduct(input.productId);
  const branch = requireBranch(input.branchId);

  const expected = availableAt(input.productId, input.branchId);
  const counted = round3(input.counted);
  const variance = round3(counted - expected);
  const id = countId(input.productId, input.branchId);

  const row: Omit<StockItem, "id"> = {
    productId: product.id,
    productName: product.name,
    sku: product.sku,
    branchId: branch.id,
    branchName: branch.name,
    onHand: counted,
    reserved: 0,
    incoming: stockRowOf(input.productId, input.branchId)?.incoming ?? 0,
    reorderPoint: product.reorderPoint,
    status: stockStatus(counted, product.reorderPoint),
    expected,
    variance,
    countedAt: new Date().toISOString(),
  };
  if (countsStore.get().some((c) => c.id === id)) countsStore.update(id, row);
  else countsStore.add({ ...row, id });

  if (variance !== 0) {
    const reference = nextRef("CNT", 3100);
    postStock(input.productId, input.branchId, variance);
    recordMovement({
      at: new Date().toISOString(),
      type: "adjustment",
      productId: input.productId,
      branchId: input.branchId,
      productName: product.name,
      sku: product.sku,
      quantity: variance,
      branchName: branch.name,
      reference,
      staffName: input.staffName ?? "Demo Owner",
      note: `Count ${id}: shelf ${counted}, book ${expected}`,
    });
  }

  return { row: { ...row, id }, variance };
}

/**
 * Set starting stock for a product at a branch that has no row yet. Products
 * already holding stock must go through an adjustment, so an opening entry can
 * never double-count quantity.
 */
export function setOpeningStock(input: {
  productId: string;
  branchId: string;
  quantity: number;
}): StockItem {
  if (!Number.isFinite(input.quantity) || input.quantity < 0)
    throw new InventoryError("Opening quantity must be zero or more.");
  const product = requireProduct(input.productId);
  const branch = requireBranch(input.branchId);
  if (stockRowOf(input.productId, input.branchId))
    throw new InventoryError(
      `${product.name} already has stock at ${branch.name} — correct it with an adjustment instead.`,
    );

  const row: Omit<StockItem, "id"> = {
    productId: product.id,
    productName: product.name,
    sku: product.sku,
    branchId: branch.id,
    branchName: branch.name,
    onHand: round3(input.quantity),
    reserved: 0,
    incoming: 0,
    reorderPoint: product.reorderPoint,
    status: stockStatus(round3(input.quantity), product.reorderPoint),
  };
  const id = openingId(input.productId, input.branchId);
  if (openingStore.get().some((r) => r.id === id)) openingStore.update(id, row);
  else openingStore.add({ ...row, id });

  if (input.quantity > 0) postStock(input.productId, input.branchId, input.quantity);

  return { ...row, id };
}

// ---- Integrity audit -----------------------------------------------------------

export type Discrepancy = {
  id: string;
  severity: "error" | "warning";
  area: "stock levels" | "product totals" | "movements" | "counts";
  message: string;
};

/**
 * Re-check the live stores against the invariants the flows enforce: one row
 * per product+branch, no negative or non-finite quantities, product totals
 * equal to the sum of their rows, balanced transfer pairs, and every typed
 * movement still listed where it belongs. Read-only — reports, never repairs.
 */
export function auditInventory(): Discrepancy[] {
  const issues: Discrepancy[] = [];
  const add = (id: string, severity: Discrepancy["severity"], area: Discrepancy["area"], message: string) =>
    issues.push({ id, severity, area, message });

  const products = productsStore.get();
  const branches = branchesStore.get();
  const rows = stockStore.get();
  const movements = movementsStore.get();

  // 1. One stock row per product+branch (schema primary key).
  const keyed = new Map<string, StockItem[]>();
  for (const row of rows) {
    const key = `${row.productId}|${row.branchId}`;
    keyed.set(key, [...(keyed.get(key) ?? []), row]);
  }
  for (const [key, group] of keyed) {
    if (group.length > 1) {
      const p = products.find((x) => x.id === group[0].productId);
      add(`dup-${key}`, "error", "stock levels", `${p?.name ?? key} has ${group.length} stock rows at one branch — quantities may double-count.`);
    }
  }

  // 2. Invalid quantities on any row.
  for (const row of rows) {
    if (!Number.isFinite(row.onHand) || row.onHand < 0)
      add(`neg-${row.id}`, "error", "stock levels", `${row.productName} at ${row.branchName} shows ${row.onHand} on hand — below zero or not a number.`);
    else if (row.reserved > row.onHand)
      add(`res-${row.id}`, "warning", "stock levels", `${row.productName} at ${row.branchName} reserves ${row.reserved} of only ${row.onHand} on hand.`);
    if (row.status !== stockStatus(row.onHand, row.reorderPoint))
      add(`status-${row.id}`, "warning", "stock levels", `${row.productName} at ${row.branchName} is listed ${row.status} but ${row.onHand} on hand says ${stockStatus(row.onHand, row.reorderPoint)}.`);
    if (!products.some((p) => p.id === row.productId))
      add(`orphan-${row.id}`, "error", "stock levels", `Stock row ${row.id} points at a product that no longer exists.`);
    if (!branches.some((b) => b.id === row.branchId))
      add(`orphanb-${row.id}`, "error", "stock levels", `Stock row ${row.id} points at a branch that no longer exists.`);
  }

  // 3. Product totals vs the sum of their rows.
  for (const p of products) {
    const own = rows.filter((r) => r.productId === p.id);
    if (own.length === 0) {
      if (p.stock !== 0)
        add(`norow-${p.id}`, "warning", "product totals", `${p.name} shows ${p.stock} in the catalog but has no branch holding it.`);
      continue;
    }
    const total = round3(own.reduce((sum, r) => sum + r.onHand, 0));
    if (total !== round3(p.stock))
      add(`drift-${p.id}`, "error", "product totals", `${p.name}: branch rows sum to ${total} but the catalog says ${p.stock}.`);
  }

  // 4. Transfers posted in-app must have both legs.
  const byRef = new Map<string, StockMovement[]>();
  for (const m of movements) {
    if (!m.productId) continue;
    byRef.set(m.reference, [...(byRef.get(m.reference) ?? []), m]);
  }
  for (const [ref, group] of byRef) {
    if (!ref.startsWith("TRF-")) continue;
    const out = group.filter((m) => m.type === "transfer_out").reduce((s, m) => s + -m.quantity, 0);
    const inSum = group.filter((m) => m.type === "transfer_in").reduce((s, m) => s + m.quantity, 0);
    if (round3(out) !== round3(inSum))
      add(`unbalanced-${ref}`, "error", "movements", `${ref} moved ${out} units out but ${inSum} in — one leg is missing.`);
  }

  // 5. Adjustment/transfer ledger must match the screens' lists.
  const refsIn = (list: { reference: string }[]) => new Set(list.map((r) => r.reference));
  const adjRefs = refsIn(adjustmentsStore.get());
  const trfRefs = refsIn(transfersStore.get());
  for (const m of movements) {
    if (m.type === "adjustment" && !adjRefs.has(m.reference))
      add(`lost-${m.reference}`, "warning", "movements", `${m.reference} adjusted stock but no longer appears on the Adjustments screen.`);
    if ((m.type === "transfer_in" || m.type === "transfer_out") && !trfRefs.has(m.reference))
      add(`lost-${m.reference}`, "warning", "movements", `${m.reference} moved stock but no longer appears on the Transfers screen.`);
  }

  // 6. Counts whose posted variance no longer matches the shelf.
  for (const c of countsStore.get()) {
    if (c.variance === undefined || c.variance === 0) continue;
    const live = stockRowOf(c.productId, c.branchId);
    if (live && round3(live.onHand) !== round3(c.onHand))
      add(`count-${c.id}`, "warning", "counts", `${c.productName} at ${c.branchName}: count expected ${c.onHand} on the shelf now, found ${live.onHand}.`);
  }

  return issues;
}
