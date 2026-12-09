"use client";

// Return flows: a customer handing goods back, and goods going back to a
// supplier. Both decide three things explicitly instead of hiding them:
// which items and how many (never more than what is returnable), whether
// physical stock moves (a sale return restocks only when the goods came back
// undamaged; a purchase return ALWAYS subtracts stock), and where the money
// goes (a drawer, a cash/bank account, or a credit against the supplier's
// open bills). Every validation runs before the first write.

import {
  branchesStore,
  cashAccountsStore,
  productsStore,
  purchaseInvoicesStore,
  purchaseReturnsStore,
  returnsStore,
  salesStore,
  supplierBillsStore,
  suppliersStore,
} from "@/lib/data/collections";
import { availableAt, recordMovement } from "@/lib/data/inventory";
import { nextDocumentRef } from "@/lib/data/documents";
import { InventoryError, postStock } from "@/lib/data/stock-posting";
import { toBase } from "@/lib/data/uom";
import { defaultTerminal, isCashMethod, recordCashMove, terminalById } from "@/lib/data/pos";
import type { PurchaseInvoice, PurchaseOrder, Sale, SaleLine } from "@/types";

const round2 = (value: number) => Math.round(value * 10000) / 100;

// Return lookups run per receipt and per invoice, and returns themselves grow
// into millions of rows. These lazy indexes rebuild once per change burst and
// then serve O(1) per lookup, the same pattern stock-posting uses for rows.

let saleReturnIndex: Map<string, Sale[]> | null = null;
returnsStore.subscribe(() => {
  saleReturnIndex = null;
});
function returnsForReceipt(receiptNo: string): Sale[] {
  if (!saleReturnIndex) {
    saleReturnIndex = new Map();
    for (const r of returnsStore.get()) {
      if (!r.originalReceiptNo) continue;
      saleReturnIndex.set(r.originalReceiptNo, [...(saleReturnIndex.get(r.originalReceiptNo) ?? []), r]);
    }
  }
  return saleReturnIndex.get(receiptNo) ?? [];
}

let purchaseReturnIndex: { byInvoice: Map<string, PurchaseOrder[]>; bySupplier: Map<string, PurchaseOrder[]> } | null = null;
purchaseReturnsStore.subscribe(() => {
  purchaseReturnIndex = null;
});
function purchaseReturnIndexes() {
  if (!purchaseReturnIndex) {
    const byInvoice = new Map<string, PurchaseOrder[]>();
    const bySupplier = new Map<string, PurchaseOrder[]>();
    for (const r of purchaseReturnsStore.get()) {
      if (r.invoiceNo) byInvoice.set(r.invoiceNo, [...(byInvoice.get(r.invoiceNo) ?? []), r]);
      if (r.returnMode === "wildcard" && r.supplierId)
        bySupplier.set(r.supplierId, [...(bySupplier.get(r.supplierId) ?? []), r]);
    }
    purchaseReturnIndex = { byInvoice, bySupplier };
  }
  return purchaseReturnIndex;
}

let invoiceIndex: Map<string, PurchaseInvoice[]> | null = null;
purchaseInvoicesStore.subscribe(() => {
  invoiceIndex = null;
});
function invoicesBySupplier(supplierName: string) {
  if (!invoiceIndex) {
    invoiceIndex = new Map();
    for (const inv of purchaseInvoicesStore.get())
      invoiceIndex.set(inv.supplierName, [...(invoiceIndex.get(inv.supplierName) ?? []), inv]);
  }
  return invoiceIndex.get(supplierName) ?? [];
}

// ---- Sale returns -------------------------------------------------------------

export type SaleReturnState = {
  refundable: number;
  refunded: number;
  lines: { line: SaleLine; alreadyReturned: number; returnable: number }[];
};

/** What is still returnable on a sale: money left, and per line. */
export function saleReturnState(sale: Sale): SaleReturnState {
  const rows = returnsForReceipt(sale.receiptNo);
  const refunded = round2(rows.reduce((sum, r) => sum + (r.total ?? 0), 0));
  const byProduct = new Map<string, number>();
  for (const r of rows)
    for (const l of r.lines ?? []) byProduct.set(l.productId, (byProduct.get(l.productId) ?? 0) + l.quantity);
  const lines = (sale.lines ?? []).map((line) => {
    const alreadyReturned = byProduct.get(line.productId) ?? 0;
    return { line, alreadyReturned, returnable: Math.max(0, line.quantity - alreadyReturned) };
  });
  return { refundable: round2(Math.max(0, sale.total - refunded)), refunded, lines };
}

/**
 * Refund a sale. Restock is the caller's explicit choice: undamaged goods go
 * back on the shelf through the posting path (with a movement per line);
 * damaged or refused goods refund money without touching stock. The refund is
 * capped at what the sale has not already given back, and the original sale
 * moves to part_returned/returned so it cannot be refunded twice over.
 */
export function recordSaleReturn(input: {
  saleId: string;
  /** productId → units coming back this time. */
  qtys: Record<string, number>;
  amount: number;
  restock: boolean;
  method: string;
  reason: string;
  staffName?: string;
}): Sale {
  const sale = salesStore.find(input.saleId);
  if (!sale) throw new InventoryError("Pick a sale that exists.");
  if (sale.status !== "completed" && sale.status !== "part_returned")
    throw new InventoryError(`A ${sale.status.replace("_", " ")} sale cannot be returned again.`);
  if (!input.reason || input.reason.trim().length < 2)
    throw new InventoryError("Give a short reason for the return.");
  if (!Number.isFinite(input.amount) || input.amount <= 0)
    throw new InventoryError("Refund amount must be a positive number.");

  const state = saleReturnState(sale);
  if (input.amount > state.refundable + 0.001)
    throw new InventoryError(
      `You asked to refund ${input.amount}, but only ${state.refundable} is left to refund on ${sale.receiptNo}.`,
    );

  const wanted = state.lines.map(({ line, returnable }) => ({
    line,
    returnable,
    qty: input.qtys[line.productId] ?? 0,
  }));
  for (const { line, returnable, qty } of wanted)
    if (!Number.isFinite(qty) || qty < 0 || qty > returnable)
      throw new InventoryError(`You asked to return ${qty} of ${line.productName}, but only ${returnable} are still returnable on ${sale.receiptNo}.`);
  const chosen = wanted.filter((w) => w.qty > 0);
  if (input.restock && (sale.lines?.length ?? 0) === 0)
    throw new InventoryError("This receipt has no item lines; refund it without restocking (or void the sale).");
  if (input.restock && chosen.length === 0)
    throw new InventoryError("Nothing to restock — set quantities or turn restocking off.");

  const reference = nextDocumentRef("stockReturn");
  const branch =
    branchesStore.get().find((b) => b.name === sale.branchName) ?? branchesStore.get()[0];
  if (!branch) throw new InventoryError("No branch exists to return goods into.");

  const at = new Date().toISOString();
  const returnLines: SaleLine[] = chosen.map(({ line, qty }) => {
    const unit = line.quantity > 0 ? line.lineTotal / line.quantity : line.unitPrice;
    return {
      productId: line.productId,
      productName: line.productName,
      sku: line.sku,
      quantity: qty,
      unitPrice: line.unitPrice,
      discount: round2(line.discount * (line.quantity > 0 ? qty / line.quantity : 1)),
      lineTotal: round2(unit * qty),
    };
  });

  if (input.restock) {
    for (const l of returnLines) {
      postStock(l.productId, branch.id, l.quantity);
      recordMovement({
        at,
        type: "return",
        productId: l.productId,
        branchId: branch.id,
        productName: l.productName,
        sku: l.sku,
        quantity: l.quantity,
        branchName: branch.name,
        reference,
        staffName: input.staffName ?? "Demo Owner",
        note: `Sale return to stock · ${input.reason.trim()}`,
      });
    }
  }

  const fullyReturned =
    chosen.length > 0
      ? state.lines.every(({ line, returnable }) => line.quantity === 0 || chosen.every((c) => c.line.productId !== line.productId || c.qty >= returnable))
      : input.amount >= state.refundable - 0.001;

  const row = returnsStore.add({
    receiptNo: reference,
    at,
    customerName: sale.customerName,
    staffName: input.staffName ?? "Demo Owner",
    branchName: sale.branchName,
    channel: sale.channel,
    items: returnLines.length || sale.items,
    total: input.amount,
    method: input.method || sale.method,
    status: fullyReturned ? "returned" : "part_returned",
    lines: returnLines,
    originalReceiptNo: sale.receiptNo,
    restocked: input.restock,
    returnReason: input.reason.trim(),
  } as Omit<Sale, "id">) as Sale;

  salesStore.update(sale.id, { status: fullyReturned ? "returned" : "part_returned" });

  // Cash out of the till that took the money, when it is still open; the sale
  // row and the return row carry the rest of the story either way.
  if (isCashMethod(row.method)) {
    const terminal = sale.terminalId ? terminalById(sale.terminalId) : defaultTerminal();
    if (terminal) recordCashMove(terminal, "out", input.amount, `Refund ${reference}`, input.staffName ?? "Demo Owner");
  }
  return row;
}

// ---- Purchase returns ----------------------------------------------------------

export const SUPPLIER_CREDIT = "supplier_credit";

/**
 * Specific-invoice mode: everything the form autofills from an invoice —
 * supplier, delivery warehouse, and per item: invoiced, already returned
 * against THIS invoice, still returnable, and on hand at the invoice's
 * warehouse right now (the return can never exceed the smaller of the two).
 */
export function invoiceReturnable(invoiceId: string) {
  const invoice = purchaseInvoicesStore.find(invoiceId);
  if (!invoice) throw new InventoryError("Pick the invoice the goods are going back against.");
  const branchOf = (name: string) => branchesStore.get().find((b) => b.name === name)?.id;
  const invoiceBranchId = invoice.branchId ?? branchOf(invoice.branchName);
  const returns = purchaseReturnIndexes().byInvoice.get(invoice.invoiceNo) ?? [];
  const returnedQty = new Map<string, number>();
  for (const r of returns)
    for (const it of r.returnedItems ?? [])
      returnedQty.set(it.productId, (returnedQty.get(it.productId) ?? 0) + it.quantity);
  const lines = (invoice.items ?? []).map((it) => {
    const alreadyReturned = returnedQty.get(it.productId) ?? 0;
    return {
      ...it,
      alreadyReturned,
      returnable: Math.max(0, it.quantity - alreadyReturned),
      onHand: invoiceBranchId ? availableAt(it.productId, invoiceBranchId) : 0,
    };
  });
  return { invoice, invoiceBranchId, lines, legacy: !invoice.items?.length };
}

/**
 * Wildcard mode: what was purchased from one supplier inside a period,
 * aggregated across that supplier's invoices — per item the quantity, the
 * unit cost last invoiced, the warehouses it arrived at, and how much has
 * already gone back on earlier wildcard returns.
 */
export function supplierPurchases(supplierId: string, from: string, to: string) {
  const supplier = suppliersStore.find(supplierId);
  if (!supplier) throw new InventoryError("Pick the supplier the goods came from.");
  const invoices = invoicesBySupplier(supplier.name).filter(
    (v) => v.items?.length && (!from || v.at.slice(0, 10) >= from) && (!to || v.at.slice(0, 10) <= to),
  );
  const branchOf = (name: string) => branchesStore.get().find((b) => b.name === name)?.id;
  const byProduct = new Map<string, { productId: string; productName: string; purchased: number; unitCost: number; warehouses: Map<string, string> }>();
  for (const inv of invoices) {
    const bid = inv.branchId ?? branchOf(inv.branchName);
    for (const it of inv.items ?? []) {
      const row = byProduct.get(it.productId) ?? { productId: it.productId, productName: it.productName, purchased: 0, unitCost: it.unitCost, warehouses: new Map<string, string>() };
      row.purchased += it.quantity;
      row.unitCost = it.unitCost;
      if (bid) {
        const b = branchesStore.find(bid);
        if (b) row.warehouses.set(bid, b.name);
      }
      byProduct.set(it.productId, row);
    }
  }
  const returned = new Map<string, number>();
  for (const r of purchaseReturnIndexes().bySupplier.get(supplierId) ?? [])
    for (const it of r.returnedItems ?? []) returned.set(it.productId, (returned.get(it.productId) ?? 0) + it.quantity);
  const items = [...byProduct.values()].map((row) => {
    const alreadyReturned = returned.get(row.productId) ?? 0;
    return { ...row, alreadyReturned, returnable: Math.max(0, row.purchased - alreadyReturned) };
  });
  return { supplier, invoices, items };
}

/**
 * Send goods back to a supplier, in either of the two shapes the shop runs:
 * against ONE purchase invoice (auto-filled, capped per item by that invoice
 * and by what the warehouse holds), or wildcard against a supplier+period
 * (capped by everything bought in the window). Warehouses follow the same
 * split: a single warehouse for the whole return — where the goods must
 * actually be linked to — or several, picking a warehouse for every item.
 * The value then lands in a chosen account or as a credit on open bills.
 * Every check runs before the first write, so a rejected return changes
 * nothing at all.
 */
export function recordPurchaseReturn(input: {
  mode: "invoice" | "wildcard";
  invoiceId?: string;
  supplierId?: string;
  from?: string;
  to?: string;
  warehouseMode: "single" | "multi";
  /** Single-warehouse mode: the one warehouse the goods leave from. */
  branchId?: string;
  /** Multi mode: every item names the warehouse it is returned from. */
  lines: { productId: string; quantity: number; unitCost?: number; branchId?: string }[];
  creditTo: string;
  reason: string;
}): PurchaseOrder {
  if (!input.reason || input.reason.trim().length < 2)
    throw new InventoryError("Give a short reason for the return.");
  const rows = (input.lines ?? []).filter((l) => l.productId && l.quantity > 0);
  if (rows.length === 0) throw new InventoryError("Add at least one returned item.");
  for (const l of rows)
    if (!Number.isFinite(l.quantity) || l.quantity <= 0)
      throw new InventoryError("Return quantities must be positive numbers.");

  const branchById = (id?: string) => (id ? branchesStore.find(id) : undefined);
  const resolveBranch = (l: { productId: string; branchId?: string }) => {
    if (input.warehouseMode === "single") {
      const b = branchById(input.branchId);
      if (!b) throw new InventoryError("Pick the warehouse the goods leave from.");
      return b;
    }
    const b = l.branchId ? branchesStore.find(l.branchId) : undefined;
    if (!b) throw new InventoryError("Pick a warehouse for every returned item.");
    return b;
  };

  let supplierName = "";
  let supplierId = input.supplierId;
  let invoiceNo: string | undefined;
  const caps = new Map<string, number>(); // productId → max units (invoice/purchase cap)
  const costHint = new Map<string, number>();
  // The unit the goods were BOUGHT in, so the stock reversal subtracts what was
  // added: returning 2 cartons must take 48 off the shelf, not 2. Caps and
  // amounts stay in that same unit — money is typed-quantity × typed-price.
  const fractionHint = new Map<string, number>();
  const linkedWarehouses = new Map<string, Set<string>>(); // productId → branch ids it was bought into

  if (input.mode === "invoice") {
    const { invoice, invoiceBranchId, lines, legacy } = invoiceReturnable(input.invoiceId ?? "");
    if (legacy)
      throw new InventoryError("This invoice predates item capture and has no line detail — use a wildcard return instead.");
    supplierName = invoice.supplierName;
    supplierId = invoice.supplierId ?? suppliersStore.get().find((s) => s.name === invoice.supplierName)?.id;
    invoiceNo = invoice.invoiceNo;
    if (input.warehouseMode === "single" && invoiceBranchId && input.branchId !== invoiceBranchId)
      throw new InventoryError(`These goods were received at ${invoice.branchName}. Pick that warehouse, or return from several warehouses instead.`);
    for (const l of lines) {
      caps.set(l.productId, l.returnable);
      costHint.set(l.productId, l.unitCost);
      fractionHint.set(l.productId, l.fraction ?? 1);
      if (invoiceBranchId) linkedWarehouses.set(l.productId, new Set([invoiceBranchId]));
    }
  } else {
    if (!supplierId || !input.from || !input.to)
      throw new InventoryError("Wildcard returns need a supplier and a purchase period.");
    const { supplier, items } = supplierPurchases(supplierId, input.from, input.to);
    supplierName = supplier.name;
    for (const l of items) {
      caps.set(l.productId, l.returnable);
      costHint.set(l.productId, l.unitCost);
      // A wildcard period aggregates several invoices that may not share a
      // pack size, so these quantities are read as base units. The cap is the
      // invoices' typed total, which equals base only while pack sizes agree —
      // a limit of the wildcard shape, not of the posting.
      fractionHint.set(l.productId, 1);
      linkedWarehouses.set(l.productId, new Set(l.warehouses.keys()));
    }
  }
  if (!supplierName) throw new InventoryError("The supplier of these goods cannot be resolved.");

  const products = rows.map((l) => {
    const product = productsStore.find(l.productId);
    if (!product) throw new InventoryError("A returned line points at a product that no longer exists.");
    const branch = resolveBranch(l);
    const cap = caps.get(l.productId);
    if (cap !== undefined && l.quantity > cap)
      throw new InventoryError(
        `You asked to return ${l.quantity} of ${product.name}, but only ${cap} ${input.mode === "invoice" ? "remain returnable on this invoice" : "were purchased from this supplier in the period"}.`,
      );
    const linked = linkedWarehouses.get(l.productId);
    if (linked && !linked.has(branch.id))
      throw new InventoryError(`${product.name} was never received at ${branch.name} — pick a warehouse the goods came into.`);
    const fraction = fractionHint.get(l.productId) ?? 1;
    const base = toBase(l.quantity, fraction);
    const onHand = availableAt(product.id, branch.id);
    // On-hand is a base count, so the comparison has to be in base too — and
    // the message quotes base, because that is the figure the shelf holds.
    if (onHand < base)
      throw new InventoryError(
        `You asked to return ${base} ${product.unitName} of ${product.name}, but ${branch.name} has only ${onHand} ${product.unitName} available.`,
      );
    const unitCost = Number.isFinite(l.unitCost) && (l.unitCost ?? 0) >= 0 ? Number(l.unitCost) : (costHint.get(l.productId) ?? product.cost);
    // qty stays the typed quantity — money is qty × unitCost — while base is
    // what actually leaves the shelf.
    return { product, qty: l.quantity, base, fraction, unitCost, branch };
  });
  const amount = round2(products.reduce((sum, p) => sum + p.qty * p.unitCost, 0));
  if (amount <= 0) throw new InventoryError("Return value must be greater than zero.");

  // Work out the money side BEFORE moving stock, so an impossible credit
  // rejects everything instead of half-applying.
  type BillCredit = { billId: string; reduce: number };
  const credits: BillCredit[] = [];
  let account: { id: string; name: string } | null = null;
  if (input.creditTo === SUPPLIER_CREDIT) {
    let left = amount;
    const open = supplierBillsStore
      .get()
      .filter((b) => b.supplierName === supplierName && b.status !== "paid" && b.total - b.paid > 0)
      .sort((a, b) => a.at.localeCompare(b.at));
    for (const bill of open) {
      if (left <= 0.001) break;
      const take = round2(Math.min(bill.total - bill.paid, left));
      credits.push({ billId: bill.id, reduce: take });
      left = round2(left - take);
    }
    if (left > 0.001)
      throw new InventoryError(
        `${supplierName} has only ${round2(amount - left)} of open bills to credit; refund the rest to an account instead.`,
      );
  } else {
    const row = cashAccountsStore.find(input.creditTo);
    if (!row) throw new InventoryError("Pick the account the refund should land in.");
    account = { id: row.id, name: row.account };
  }

  const reference = nextDocumentRef("purchaseReturn");
  const at = new Date().toISOString();
  const returnedItems = products.map(({ product, qty, fraction, unitCost, branch }) => ({
    productId: product.id,
    productName: product.name,
    // As returned, in the unit it was bought in — the paper figure.
    quantity: qty,
    unitCost,
    fraction,
    baseUnitName: product.unitName,
    branchId: branch.id,
    branchName: branch.name,
  }));

  for (const { product, base, branch } of products) {
    // Base units leave the shelf: the invoice added 2 × 24, the return takes 48.
    postStock(product.id, branch.id, -base);
    recordMovement({
      at,
      type: "return",
      productId: product.id,
      branchId: branch.id,
      productName: product.name,
      sku: product.sku,
      quantity: -base,
      branchName: branch.name,
      reference,
      staffName: "Demo Owner",
      note: `Purchase return to ${supplierName} · ${input.reason.trim()}`,
    });
  }

  if (account) {
    const row = cashAccountsStore.find(account!.id)!;
    cashAccountsStore.update(row.id, { balance: round2(row.balance + amount) });
  } else {
    for (const c of credits) {
      const bill = supplierBillsStore.find(c.billId)!;
      const total = round2(Math.max(bill.paid, bill.total - c.reduce));
      supplierBillsStore.update(bill.id, {
        total,
        status: bill.paid >= total ? "paid" : "part_paid",
      });
    }
  }

  const warehouseNames = [...new Set(returnedItems.map((r) => r.branchName))];
  return purchaseReturnsStore.add({
    orderNo: reference,
    supplierName,
    supplierId,
    branchName: warehouseNames.join(", "),
    at: at.slice(0, 10),
    expectedAt: "",
    lines: returnedItems.length,
    total: amount,
    status: "sent",
    returnedItems,
    creditTo: account ? account.name : "Supplier credit",
    returnReason: input.reason.trim(),
    invoiceNo,
    returnMode: input.mode,
    periodFrom: input.mode === "wildcard" ? input.from : undefined,
    periodTo: input.mode === "wildcard" ? input.to : undefined,
    warehouseMode: input.warehouseMode,
  } as Omit<PurchaseOrder, "id">) as PurchaseOrder;
}
