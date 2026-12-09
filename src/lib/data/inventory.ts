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
import { nextDocumentRef } from "@/lib/data/documents";
import { formatLineQty, round3, toBase, unitSnapshot, type UnitSnapshot } from "@/lib/data/uom";
import type { Product, StockItem, StockMovement, StockTransfer } from "@/types";

export { InventoryError };

function requireProduct(productId: string) {
  const product = productsStore.find(productId);
  if (!product) throw new InventoryError("Pick a product that exists in the catalog.");
  return product;
}

function requireBranch(branchId: string) {
  const branch = branchesStore.find(branchId);
  if (!branch) throw new InventoryError("Pick a branch that exists.");
  return branch;
}

/**
 * Write one movement to the full audit trail, and mirror adjustments to their
 * screen's list. Transfers are NOT mirrored here: their header row is written
 * by createTransfer and linked to these movements through the shared
 * reference, which is what the integrity audit reconciles.
 * Exported for the returns flows, which post through the same ledger.
 */
export function recordMovement(movement: Omit<StockMovement, "id">): StockMovement {
  const row = movementsStore.add({ ...movement }) as StockMovement;
  if (movement.type === "adjustment") adjustmentsStore.add({ ...movement, id: `adj-${row.id}` });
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
      `${product.name}: you asked to remove ${-input.quantity}, but only ${row.onHand} are available at ${branch.name}.`,
    );

  const reference = nextDocumentRef("adjustment");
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

// ---- Transfers ---------------------------------------------------------------

/**
 * One transfer line with the unit question already settled: `quantity` is base
 * units, `units` is the snapshot the paper needs. Every path — typed today,
 * approved from a request tomorrow — hands these to writeTransfer, so the
 * multiplication happens once and an approval of stored base quantities cannot
 * convert a second time.
 */
type TransferRow = { productId: string; quantity: number; units: UnitSnapshot };

/**
 * The one multiplication on the transfer path. The fraction comes from the
 * product as it is NOW, which is right for a line being typed now: the product
 * is today's statement, the line is the record of the past.
 */
function transferRow(
  product: Product,
  line: { productId: string; quantity: number; unitName?: string },
): TransferRow {
  const units = unitSnapshot(product, line.unitName);
  // A unit the product no longer trades in must be refused, not quietly read as
  // the base unit: "5 Carton" becoming "5 Piece" is a 24× stock error.
  if (line.unitName && units.unitName !== line.unitName)
    throw new InventoryError(`${product.name} is not stocked in ${line.unitName}.`);
  return { productId: product.id, quantity: toBase(line.quantity, units.fraction), units };
}

/** The line as the document keeps it: base quantity plus the unit snapshot. */
function transferLine(row: TransferRow, product: Product): StockTransfer["lines"][number] {
  const typed = row.units.fraction !== 1;
  return {
    productId: product.id,
    productName: product.name,
    sku: product.sku,
    quantity: row.quantity,
    unitName: typed ? row.units.unitName : undefined,
    unitCode: typed ? row.units.unitCode : undefined,
    fraction: typed ? row.units.fraction : undefined,
    baseUnitName: row.units.baseUnitName,
    baseUnitCode: row.units.baseUnitCode,
  };
}

/** "2 Carton ×24" — the ledger note restates what the line meant. */
function sizedNote(line: StockTransfer["lines"][number]): string {
  const text = formatLineQty(line);
  return line.fraction && line.fraction !== 1 ? `${text} ×${line.fraction}` : text;
}

/** A typed yyyy-mm-dd keeps the real time of day, so the list reads like the paper. */
function normaliseAt(at?: string): string {
  if (!at) return new Date().toISOString();
  if (at.length !== 10) return at;
  const stamp = new Date();
  const [y, m, d] = at.split("-").map(Number);
  stamp.setFullYear(y, m - 1, d);
  return stamp.toISOString();
}

/**
 * Move stock between branches as one document: a date, a route, notes, and a
 * line table of items. Every line is validated against the origin's on-hand
 * BEFORE anything is written — including two lines naming the same product —
 * then each line posts both legs (out at the origin, in at the destination)
 * under the header's single reference, so a transfer can never exist with one
 * leg only or leave the origin below zero.
 *
 * `rows` arrive in base units: the only multiplication is in transferRow.
 */
function writeTransfer(input: {
  at: string;
  from: { id: string; name: string };
  to: { id: string; name: string };
  notes?: string;
  staffName: string;
  reference: string;
  rows: TransferRow[];
}): StockTransfer {
  // Aggregate by product first: the stock check must see the whole request,
  // not one line at a time.
  const perProduct = new Map<string, number>();
  for (const r of input.rows)
    perProduct.set(r.productId, round3((perProduct.get(r.productId) ?? 0) + r.quantity));
  for (const [productId, qty] of perProduct) {
    const product = requireProduct(productId);
    const available = availableAt(productId, input.from.id);
    if (available < qty)
      throw new InventoryError(
        `${product.name}: you asked to send ${qty} from ${input.from.name}, but only ${available} are available there.`,
      );
  }

  const route = `${input.from.name} → ${input.to.name}`;
  const lines: StockTransfer["lines"] = [];
  for (const row of input.rows) {
    const product = requireProduct(row.productId);
    const line = transferLine(row, product);
    lines.push(line);

    postStock(product.id, input.from.id, -row.quantity);
    recordMovement({
      at: input.at,
      type: "transfer_out",
      productId: product.id,
      branchId: input.from.id,
      productName: product.name,
      sku: product.sku,
      quantity: -row.quantity,
      branchName: route,
      reference: input.reference,
      staffName: input.staffName,
      note: `Sent from ${input.from.name} to ${input.to.name}${input.notes ? ` · ${input.notes.trim()}` : ""} · ${sizedNote(line)}`,
    });

    postStock(product.id, input.to.id, row.quantity);
    recordMovement({
      at: input.at,
      type: "transfer_in",
      productId: product.id,
      branchId: input.to.id,
      productName: product.name,
      sku: product.sku,
      quantity: row.quantity,
      branchName: route,
      reference: input.reference,
      staffName: input.staffName,
      note: `Received at ${input.to.name} from ${input.from.name}`,
    });
  }

  return transfersStore.add({
    reference: input.reference,
    at: input.at,
    fromBranchId: input.from.id,
    fromBranchName: input.from.name,
    toBranchId: input.to.id,
    toBranchName: input.to.name,
    status: "received",
    staffName: input.staffName,
    notes: input.notes?.trim() || undefined,
    lines,
  } as Omit<StockTransfer, "id">);
}

export function createTransfer(input: {
  at?: string;
  fromBranchId: string;
  toBranchId: string;
  notes?: string;
  staffName?: string;
  /** `quantity` is what the typist entered; `unitName` names the unit it was entered in. */
  lines: { productId: string; quantity: number; unitName?: string }[];
  /**
   * Set only by approval: the executed transfer keeps the request's number,
   * so the paper trail reads one document from ask to move instead of two
   * unrelated ones.
   */
  existingReference?: string;
}): StockTransfer {
  if (input.fromBranchId === input.toBranchId)
    throw new InventoryError("Origin and destination must be different warehouses.");
  const from = requireBranch(input.fromBranchId);
  const to = requireBranch(input.toBranchId);
  // A line typed in boxes of twelve moves twelve times the units: everything
  // downstream (aggregation, stock checks, postings, the header's lines) is in
  // base units so the ledger keeps one unit of truth.
  const rows = (input.lines ?? [])
    .filter((l) => l.productId && l.quantity > 0)
    .map((l) => transferRow(requireProduct(l.productId), l));
  if (rows.length === 0) throw new InventoryError("Add at least one item to transfer.");

  return writeTransfer({
    at: normaliseAt(input.at),
    from,
    to,
    notes: input.notes,
    staffName: input.staffName ?? "Demo Owner",
    reference: input.existingReference ?? nextDocumentRef("transfer"),
    rows,
  });
}

// ---- Counts and opening stock -------------------------------------------------

/**
 * A transfer REQUEST: the same document as a transfer — date, route, notes,
 * unit-aware lines — but it moves nothing. No stock is posted and no movement
 * is written; the shelf and ledger stay untouched until someone approves and
 * fulfils it with createTransfer. That is the whole point: plan the move now,
 * execute it when the goods are ready.
 */
export function createTransferRequest(input: {
  at?: string;
  fromBranchId: string;
  toBranchId: string;
  notes?: string;
  staffName?: string;
  /** `quantity` is what the typist entered; `unitName` names the unit it was entered in. */
  lines: { productId: string; quantity: number; unitName?: string }[];
}): StockTransfer {
  if (input.fromBranchId === input.toBranchId)
    throw new InventoryError("Origin and destination must be different warehouses.");
  const from = requireBranch(input.fromBranchId);
  const to = requireBranch(input.toBranchId);
  const rows = (input.lines ?? [])
    .filter((l) => l.productId && l.quantity > 0)
    .map((l) => transferRow(requireProduct(l.productId), l));
  if (rows.length === 0) throw new InventoryError("Add at least one item to the request.");
  for (const r of rows)
    if (!Number.isFinite(r.quantity) || r.quantity <= 0)
      throw new InventoryError("Every request line needs a positive quantity.");

  const at = normaliseAt(input.at);

  // Deliberately NO availableAt check: a request is raised precisely when the
  // stock is not where it needs to be yet. It is approved against the on-hand
  // picture of its own time, not this one.
  const lines: StockTransfer["lines"] = rows.map((r) => transferLine(r, requireProduct(r.productId)));

  return transfersStore.add({
    reference: nextDocumentRef("transfer"),
    at,
    fromBranchId: input.fromBranchId,
    fromBranchName: from.name,
    toBranchId: input.toBranchId,
    toBranchName: to.name,
    status: "requested",
    staffName: input.staffName ?? "Demo Owner",
    notes: input.notes?.trim() || undefined,
    lines,
  } as Omit<StockTransfer, "id">);
}

/**
 * Declining is the only way a request leaves this screen without becoming a
 * move. A decline is kept, not deleted: the paper trail shows who asked, what
 * was wanted, and that it was answered.
 */
export function cancelTransferRequest(id: string): boolean {
  const row = transfersStore.find(id);
  if (!row || row.status !== "requested") return false;
  transfersStore.update(id, { status: "declined" });
  return true;
}

/**
 * Approving a request EXECUTES it: the stored lines are already base-unit
 * quantities, so they post straight through writeTransfer — which runs the
 * real stock check, moves both warehouses and writes the movement legs under
 * the request's own reference. If the origin cannot ship today, nothing at
 * all changes and the error says exactly what was asked versus what exists.
 * On success the pending row is replaced by the executed document: one paper
 * from ask to move, never two copies of the same fact.
 */
export function approveTransferRequest(id: string): StockTransfer {
  const request = transfersStore.find(id);
  if (!request) throw new InventoryError("That request no longer exists.");
  if (request.status !== "requested")
    throw new InventoryError(`${request.reference} is ${request.status} — only an open request can be approved.`);

  // The request already holds base quantities and the unit snapshot taken when
  // it was raised. Nothing here may call toBase: that would multiply a stored
  // 48 by 24 and ship 1152. A unit or fraction edited since then must not
  // change what was asked for, so the snapshot is used verbatim.
  const rows: TransferRow[] = request.lines.map((l) => {
    const product = requireProduct(l.productId);
    return {
      productId: l.productId,
      quantity: l.quantity,
      units: {
        unitName: l.unitName ?? l.baseUnitName ?? product.unitName,
        unitCode: l.unitCode ?? "",
        fraction: l.fraction ?? 1,
        baseUnitName: l.baseUnitName ?? product.unitName,
        baseUnitCode: l.baseUnitCode ?? "",
      },
    };
  });

  const transfer = writeTransfer({
    at: request.at,
    from: { id: request.fromBranchId, name: request.fromBranchName },
    to: { id: request.toBranchId, name: request.toBranchName },
    notes: request.notes,
    staffName: request.staffName,
    reference: request.reference,
    rows,
  });
  transfersStore.remove(id);
  return transfer;
}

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
  if (countsStore.find(id)) countsStore.update(id, row);
  else countsStore.add({ ...row, id });

  if (variance !== 0) {
    const reference = nextDocumentRef("count");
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
  if (openingStore.find(id)) openingStore.update(id, row);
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
 * Re-check the stores against the invariants the flows enforce. Read-only —
 * reports, never repairs. Bounded by design for big data: stock_levels and
 * counts are current-state tables (products × branches), and the movement
 * checks scan only the most recent rows — a full-history audit is a scheduled
 * server job over indexed columns, not something a browser pass should ever
 * attempt on 10M rows. Cost per call: O(stock rows + movement window +
 * products), never O(movements total).
 */
const MOVEMENT_AUDIT_WINDOW = 5000;

export function auditInventory(snapshot?: {
  rows?: StockItem[];
  products?: { id: string; name: string; stock: number }[];
  movements?: StockMovement[];
  counts?: StockItem[];
}): Discrepancy[] {
  const issues: Discrepancy[] = [];
  const add = (id: string, severity: Discrepancy["severity"], area: Discrepancy["area"], message: string) =>
    issues.push({ id, severity, area, message });

  const products = snapshot?.products ?? productsStore.get();
  const branches = branchesStore.get();
  const rows = snapshot?.rows ?? stockStore.get();
  const allMovements = snapshot?.movements ?? movementsStore.get();
  const movements = allMovements.slice(-MOVEMENT_AUDIT_WINDOW);
  const countRows = snapshot?.counts ?? countsStore.get();

  // Membership indexes first: every later check must be O(1) per row, not a
  // scan of the catalog per stock row.
  const productIds = new Set(products.map((p) => p.id));
  const branchIds = new Set(branches.map((b) => b.id));
  const rowsByProduct = new Map<string, StockItem[]>();
  const keyed = new Map<string, StockItem[]>();
  for (const row of rows) {
    const key = `${row.productId}|${row.branchId}`;
    keyed.set(key, [...(keyed.get(key) ?? []), row]);
    rowsByProduct.set(row.productId, [...(rowsByProduct.get(row.productId) ?? []), row]);
  }

  // 1. One stock row per product+branch (schema primary key).
  for (const [key, group] of keyed) {
    if (group.length > 1) {
      const p = productsStore.find(group[0].productId);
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
    if (!productIds.has(row.productId))
      add(`orphan-${row.id}`, "error", "stock levels", `Stock row ${row.id} points at a product that no longer exists.`);
    if (!branchIds.has(row.branchId))
      add(`orphanb-${row.id}`, "error", "stock levels", `Stock row ${row.id} points at a branch that no longer exists.`);
  }

  // 3. Product totals vs the sum of their rows — one pass over the rows.
  for (const p of products) {
    const own = rowsByProduct.get(p.id);
    if (!own || own.length === 0) {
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
  for (const c of countRows) {
    if (c.variance === undefined || c.variance === 0) continue;
    const live = stockRowOf(c.productId, c.branchId);
    if (live && round3(live.onHand) !== round3(c.onHand))
      add(`count-${c.id}`, "warning", "counts", `${c.productName} at ${c.branchName}: count expected ${c.onHand} on the shelf now, found ${live.onHand}.`);
  }

  return issues;
}
