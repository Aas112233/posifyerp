// The counter layer: the tills a shop has, who may stand behind each one, the
// drawer each shift balances against, and the money that moved through it.
//
// Three rules shape everything below:
//
//  1. A shift is a record, not a mode. Opening a drawer adds a row; closing it
//     writes what was counted and the variance. Reusing one row would erase the
//     variance the moment the next cashier clocked in — the one number a manager
//     still has to answer for.
//  2. Money and stock move together. A sale that only writes a sales row leaves
//     the shelf and the ledger disagreeing, so completing a sale decrements the
//     branch stock and logs a movement in the same call. A void reverses both.
//  3. Anything that can move money without a sale is attributable. Drawer moves,
//     voids, operator changes and configuration edits land in `posAuditStore`
//     with a person and a time attached.
//
// The till screen (components/pos/pos-screen.tsx) only renders and calls in
// here; the arithmetic a sale is priced with lives in `posTotals` so the paper,
// the sales list and the drawer expectation cannot drift apart.

import {
  branchesStore,
  movementsStore,
  paymentTypesStore,
  productsStore,
  registersStore,
  salesStore,
  staffStore,
  stockStore,
} from "@/lib/data/collections";
import { createCollection } from "@/lib/data/store";
import { InventoryError, postStock, stockRowOf, stockRowsOfProduct } from "@/lib/data/stock-posting";
import { round3, toBase } from "@/lib/data/uom";
import { cardById, redeemGiftCard, refundToCard, spendableOf } from "@/lib/data/gift-cards";
import {
  earnForSale,
  loyaltySettings,
  pointsForSale,
  redeemPoints,
  redeemablePointsFor,
  reverseLoyaltyForVoid,
} from "@/lib/data/loyalty";

import type {
  CartLine,
  CashMove,
  PosAuditEvent,
  PosAuditKind,
  PosHold,
  PosPrintFlags,
  PosTerminal,
  Register,
  Sale,
  SaleLine,
  SaleTender,
} from "@/types";

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

/**
 * Cash rounding of a grand total — 0 or negative leaves it alone. Lives here
 * rather than in the printing layer because the till, not the printer, decides
 * what the customer owes.
 */
export function roundToIncrement(total: number, increment: number): number {
  if (!increment || increment <= 0) return round2(total);
  return round2(Math.round(total / increment) * increment);
}

// ---- The tills -------------------------------------------------------------

/**
 * A seeded demo PIN so the approval flow can be tried before anyone sets one:
 * 1234 on the main counter. The value stored is a salted hash, never the PIN —
 * a counter's approval code is a credential like any other. A real deployment
 * verifies it server-side with Argon2id; the browser never sees the hash.
 */
const DEMO_PIN_SALT = "posify-demo";
const DEMO_PIN_HASH = "b180542590ab2df739e7f5176e3991075c36f2a63166a435e8b4a77d6bbd3def";

export const posTerminalsStore = createCollection<PosTerminal>([
  {
    id: "pos-main",
    name: "Main counter",
    active: true,
    format: "thermal-80",
    printOnSale: true,
    taxRate: 15,
    taxInclusive: false,
    roundingIncrement: 0,
    quickAmounts: [100, 200, 500, 1000],
    receiptPrefix: "RCP",
    receiptNext: 50001,
    defaultCustomerName: "Walk-in Customer",
    staffNames: ["Demo Cashier", "Demo Owner"],
    cashierName: "Demo Cashier",
    branchName: "Main Branch",
    registerId: "rg-1",
    openingCash: 200,
    requireShift: true,
    requireCustomer: false,
    customerRequiredAbove: 500,
    allowDiscount: true,
    maxDiscountPercent: 20,
    allowPriceChange: false,
    allowNegativeStock: false,
    enterAddsFirst: true,
    clearSearchAfterAdd: true,
    requireApproval: true,
    approvalPinHash: DEMO_PIN_HASH,
    approvalPinSalt: DEMO_PIN_SALT,
    voidWindowMinutes: 15,
    cashOutLimit: 100,
    holdExpiryMinutes: 240,
    header: "Thank you for shopping with us",
    footer: "Please keep this receipt — it is required for any exchange.",
    showLogo: true,
    showTin: true,
    showTaxLines: true,
    showItemsCode: false,
    showCashier: true,
    showBarcode: true,
    returnPolicy: "Exchangeable within 7 days with this receipt. Perishables are not returnable.",
  },
  {
    id: "pos-mall",
    name: "Mall kiosk",
    active: true,
    format: "thermal-58",
    printOnSale: true,
    taxRate: 15,
    // A kiosk prices its shelf labels tax-inclusive; carving the tax out keeps
    // the ticket price and the receipt total the same number.
    taxInclusive: true,
    // Small change does not circulate at the kiosk, so totals round to the nearest 50 cent.
    roundingIncrement: 0.5,
    quickAmounts: [50, 100, 200],
    receiptPrefix: "RCM",
    receiptNext: 1001,
    defaultCustomerName: "Walk-in Customer",
    staffNames: ["Sara Tesfaye"],
    cashierName: "Sara Tesfaye",
    branchName: "Mall",
    registerId: "rg-3",
    openingCash: 150,
    requireShift: true,
    requireCustomer: false,
    customerRequiredAbove: 0,
    // A kiosk does not discount, but it never stops selling over a stock counting error.
    allowDiscount: false,
    maxDiscountPercent: 0,
    allowPriceChange: false,
    allowNegativeStock: true,
    enterAddsFirst: true,
    clearSearchAfterAdd: false,
    requireApproval: false,
    approvalPinHash: "",
    approvalPinSalt: "",
    voidWindowMinutes: 15,
    cashOutLimit: 100,
    holdExpiryMinutes: 240,
    header: "Mall kiosk — thank you",
    footer: "Please keep this receipt — it is required for any exchange.",
    showLogo: true,
    showTin: true,
    showTaxLines: true,
    showItemsCode: true,
    showCashier: false,
    showBarcode: false,
    returnPolicy: "Exchanges within 3 days at the Mall counter, with this receipt.",
  },
]);

export const terminals = () => posTerminalsStore.get();

/** What the POS switcher offers: a disabled till cannot take a sale. */
export const activeTerminals = () => posTerminalsStore.get().filter((t) => t.active);

/** Used by anything that prints without being told a till (documents, A4 sheets). */
export const defaultTerminal = () =>
  activeTerminals()[0] ?? posTerminalsStore.get()[0];

/** Never returns undefined: a document whose till was deleted falls back to the default. */
export const terminalById = (id?: string) =>
  posTerminalsStore.get().find((t) => t.id === id) ?? defaultTerminal();

export const terminalName = (id?: string) => terminalById(id)?.name ?? "POS";

/** The visibility switches, copied onto a document so its paper never changes. */
export const printFlagsOf = (t: PosTerminal): PosPrintFlags => ({
  logo: t.showLogo,
  tin: t.showTin,
  taxLines: t.showTaxLines,
  sku: t.showItemsCode,
  cashier: t.showCashier,
  barcode: t.showBarcode,
});

// ---- Configuration health --------------------------------------------------

export type TerminalIssue = {
  level: "error" | "warning";
  message: string;
};

/**
 * What is wrong with a counter, in the terms an operator can fix. Checked before
 * a till is enabled and shown on POS setup, because every one of these fails
 * silently at the counter otherwise: two tills sharing a prefix hand out the same
 * receipt number, two tills sharing a drawer merge two cash counts, and an
 * approval switch with no PIN locks the cashier out of the void they need.
 */
export function terminalIssues(
  terminal: PosTerminal,
  all: PosTerminal[] = posTerminalsStore.get(),
): TerminalIssue[] {
  const issues: TerminalIssue[] = [];
  const prefix = terminal.receiptPrefix.trim().toUpperCase();
  const others = all.filter((t) => t.id !== terminal.id);

  if (!terminal.name.trim()) {
    issues.push({ level: "error", message: "The till has no name." });
  }
  if (!prefix) {
    issues.push({ level: "error", message: "No receipt prefix — the counter cannot issue a number." });
  } else if (others.some((t) => t.receiptPrefix.trim().toUpperCase() === prefix)) {
    issues.push({
      level: "error",
      message: `Prefix ${prefix} is already used by another till, so two counters would print the same receipt number.`,
    });
  }
  if (!terminal.branchName.trim()) {
    issues.push({ level: "error", message: "No location — sales would have nowhere to be booked." });
  }
  if (!terminal.cashierName.trim()) {
    issues.push({ level: "error", message: "No operator — nobody can open this till." });
  }
  if (terminal.registerId && others.some((t) => t.registerId === terminal.registerId)) {
    issues.push({
      level: "error",
      message: "Another till balances against the same drawer, which would merge two cash counts.",
    });
  }
  if (terminal.taxRate < 0 || terminal.taxRate > 100) {
    issues.push({ level: "error", message: "Tax rate must sit between 0 and 100%." });
  }
  if (terminal.openingCash < 0) {
    issues.push({ level: "error", message: "The float cannot be negative." });
  }
  if (terminal.allowDiscount && terminal.maxDiscountPercent <= 0) {
    issues.push({ level: "warning", message: "Discounts are on with a 0% ceiling, so the box does nothing." });
  }
  if (terminal.requireApproval && !terminal.approvalPinHash) {
    issues.push({
      // A draft till may be saved before its PIN is set; a live one may not run
      // with the switch on, because every void it protects would be refused.
      level: terminal.active ? "error" : "warning",
      message: "Approval is required but no PIN is set — voids and large cash-outs would be refused.",
    });
  }
  if (terminal.active && terminal.staffNames.length === 0) {
    issues.push({
      level: "warning",
      message: "No crew assigned, so any active staff member can run this counter.",
    });
  }
  return issues;
}

/** True when nothing blocking stands between this till and taking money. */
export const isTerminalReady = (terminal: PosTerminal, all?: PosTerminal[]) =>
  terminalIssues(terminal, all).every((issue) => issue.level !== "error");

// ---- The audit trail -------------------------------------------------------

/**
 * Newest entries are trimmed past this many, so a long-lived browser session
 * cannot grow without bound. A backend keeps the full log; the screen only ever
 * reads the recent tail.
 */
const AUDIT_LIMIT = 500;

export const posAuditStore = createCollection<PosAuditEvent>([]);

export function logPosEvent(input: {
  terminal: PosTerminal;
  kind: PosAuditKind;
  actor: string;
  detail: string;
  amount?: number;
  reference?: string;
}): PosAuditEvent {
  const row: PosAuditEvent = {
    id: `pa-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    at: new Date().toISOString(),
    terminalId: input.terminal.id,
    terminalName: input.terminal.name,
    kind: input.kind,
    actor: input.actor || "Unknown",
    amount: input.amount,
    reference: input.reference,
    detail: input.detail,
  };
  posAuditStore.add(row);
  const rows = posAuditStore.get();
  if (rows.length > AUDIT_LIMIT) {
    for (const stale of rows.slice(0, rows.length - AUDIT_LIMIT)) posAuditStore.remove(stale.id);
  }
  return row;
}

/** A counter's log, newest first. */
export const auditFor = (terminalId: string, limit = 50) =>
  posAuditStore
    .get()
    .filter((event) => event.terminalId === terminalId)
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, limit);

/**
 * Write a configuration change through this instead of the raw store, so the
 * back office leaves the same trail the counter does. A discount ceiling or a
 * tax rate changed without a record is exactly the change nobody can explain
 * three months later.
 */
export function updateTerminal(id: string, patch: Partial<PosTerminal>, actor = "POS setup") {
  const before = posTerminalsStore.get().find((t) => t.id === id);
  if (!before) return;
  posTerminalsStore.update(id, patch);
  const changed = Object.keys(patch).filter(
    (key) => (before as Record<string, unknown>)[key] !== (patch as Record<string, unknown>)[key],
  );
  if (changed.length === 0) return;
  logPosEvent({
    terminal: { ...before, ...patch },
    kind: "config",
    actor,
    reference: changed.join(", "),
    detail: `Changed ${changed.join(", ")}.`,
  });
}

/** Create a counter and record who brought it into existence. */
export function createTerminal(row: PosTerminal, actor = "POS setup") {
  posTerminalsStore.add(row);
  logPosEvent({
    terminal: row,
    kind: "config",
    actor,
    reference: "created",
    detail: `Till created at ${row.branchName}.`,
  });
}

// ---- Receipt numbering -----------------------------------------------------

/**
 * The next receipt number, moving this till's own counter on. The sequence
 * belongs to a counter — two registers must never share one — so it is stored
 * per row. POS setup refuses a duplicate prefix, which is what keeps two tills
 * from issuing the same number.
 *
 * The read-then-write below is atomic inside one tab (JavaScript is single
 * threaded) but not across two devices. The server owns this counter:
 *
 *     UPDATE receipt_sequences SET next_number = next_number + 1
 *      WHERE terminal_id = $1
 *  RETURNING next_number;
 *
 * which serialises the allocation on the row lock. A gap in the sequence is
 * acceptable — a refused sale, a void, a reprint — a duplicate is not.
 */
export function nextReceiptNumber(terminalId?: string): string {
  const terminal = terminalById(terminalId);
  const number = String(terminal.receiptNext).padStart(5, "0");
  posTerminalsStore.update(terminal.id, { receiptNext: terminal.receiptNext + 1 });
  return `${terminal.receiptPrefix}-${number}`;
}

// ---- Who may run a till ----------------------------------------------------

/** Active staff this till accepts. An empty assignment means the till is open to all. */
export function staffAllowedOn(terminal: PosTerminal) {
  const active = staffStore.get().filter((s) => s.status === "active");
  return terminal.staffNames.length === 0
    ? active
    : active.filter((s) => terminal.staffNames.includes(s.name));
}

/** Who the till opens with: the terminal's operator if still allowed, else the first allowed. */
export function defaultCashierFor(terminal: PosTerminal): string {
  const allowed = staffAllowedOn(terminal);
  const named = allowed.find((s) => s.name === terminal.cashierName);
  if (named) return named.name;
  return allowed[0]?.name ?? terminal.cashierName;
}

// ---- Cashier rules on a sale -----------------------------------------------

/** True when this total may not be taken anonymously. */
export const needsCustomer = (terminal: PosTerminal, total: number) =>
  terminal.requireCustomer ||
  (terminal.customerRequiredAbove > 0 && total > terminal.customerRequiredAbove);

/** Most that may come off one line, in money, given the till's percentage ceiling. */
export const discountCeiling = (terminal: PosTerminal, lineGross: number) =>
  round2((lineGross * terminal.maxDiscountPercent) / 100);

// ---- The maths a sale is priced with ---------------------------------------

export type PosTotals = {
  /** Lines at catalog price, before any discount. */
  gross: number;
  /** Money taken off the lines. */
  lineDiscount: number;
  /** What the goods actually sell for, tax treatment aside. */
  net: number;
  /** The tax inside the total, whether it was added or carved out. */
  tax: number;
  /** What rounding moved the total by. Positive means the customer paid more. */
  rounding: number;
  total: number;
};

/**
 * The one place a counter total is calculated. When the catalog is priced
 * tax-inclusive the tax is carved back out of the net and the total stays what
 * the shelf label says; otherwise it is added on top. Cash rounding is applied
 * last, to the grand total, and the amount it moved is kept so the drawer count
 * can be reconciled against a receipt that does not add up to the penny.
 */
export function posTotals(terminal: PosTerminal, lines: CartLine[]): PosTotals {
  const gross = round2(lines.reduce((sum, l) => sum + l.price * l.quantity, 0));
  const lineDiscount = round2(
    lines.reduce((sum, l) => sum + Math.min(Math.max(l.discount, 0), l.price * l.quantity), 0),
  );
  const net = round2(gross - lineDiscount);
  const rate = Math.max(0, terminal.taxRate) / 100;
  const tax = terminal.taxInclusive ? round2(net - net / (1 + rate)) : round2(net * rate);
  const beforeRounding = terminal.taxInclusive ? net : round2(net + tax);
  const total = roundToIncrement(beforeRounding, terminal.roundingIncrement);
  return { gross, lineDiscount, net, tax, rounding: round2(total - beforeRounding), total };
}

/** The basket as the sale row and the paper will hold it. */
export const saleLinesOf = (lines: CartLine[]): SaleLine[] =>
  lines.map((l) => ({
    productId: l.productId,
    productName: l.name,
    sku: l.sku,
    quantity: l.quantity,
    unitPrice: l.price,
    discount: round2(l.discount),
    lineTotal: round2(l.price * l.quantity - l.discount),
  }));

// ---- Stock -----------------------------------------------------------------

/**
 * All-or-nothing stock check for a basket. Every line is measured against the
 * branch (or, when the branch has no row yet, the rest of the business) before
 * anything is written, so a rejected sale leaves no sale row, no movements and
 * no moved stock behind.
 */
export function assertSaleStock(terminal: PosTerminal, lines: SaleLine[]) {
  const wanted = new Map<string, { qty: number; name: string }>();
  for (const line of lines) {
    // Stock is counted in base units, the basket is rung in whatever unit the
    // cashier picked: one carton of 24 has to be checked as 24, or the till
    // happily sells 24× the shelf.
    const qty = toBase(line.quantity, line.fraction);
    const prev = wanted.get(line.productId);
    wanted.set(line.productId, { qty: round3((prev?.qty ?? 0) + qty), name: prev?.name ?? line.productName });
  }

  const branch = branchesStore.get().find((b) => b.name === terminal.branchName);
  for (const [productId, { qty, name }] of wanted) {
    const product = productsStore.get().find((p) => p.id === productId);
    if (!product) throw new InventoryError(`${name} is no longer in the catalog — nothing was sold.`);
    const row = branch ? stockRowOf(productId, branch.id) : undefined;
    const elsewhere = round3(stockRowsOfProduct(productId).reduce((sum, s) => sum + Math.max(0, s.onHand), 0));
    const coverable = row ? row.onHand : elsewhere > 0 ? elsewhere : product.stock;
    if (coverable < qty)
      throw new InventoryError(
        `You requested ${qty} of ${product.name}, but only ${coverable} are available at ${terminal.branchName}. Nothing was sold.`,
      );
  }
}

/**
 * Move the basket through the stock ledger. `direction` is -1 when the goods
 * leave the shop and +1 when a void puts them back. Each line gets its own
 * movement row so the inventory screen can trace a unit back to a receipt.
 */
export function postSaleStock(
  terminal: PosTerminal,
  receiptNo: string,
  actor: string,
  lines: SaleLine[],
  direction: 1 | -1,
) {
  if (direction < 0) assertSaleStock(terminal, lines);
  const branch = branchesStore.get().find((b) => b.name === terminal.branchName);
  const branchId = branch?.id ?? branchesStore.get()[0]?.id ?? "br-1";
  const at = new Date().toISOString();
  for (const line of lines) {
    // The same conversion the stock check used — a sale rung in cartons takes
    // 24 out of the shelf per carton, and a void puts back exactly what it took.
    const delta = direction * toBase(line.quantity, line.fraction);
    postStock(line.productId, branchId, delta);
    movementsStore.add({
      at,
      type: direction < 0 ? "sale" : "return",
      productName: line.productName,
      sku: line.sku,
      quantity: delta,
      branchName: terminal.branchName,
      reference: receiptNo,
      staffName: actor,
    });
  }
}

// ---- The drawer ------------------------------------------------------------

/**
 * Every shift a counter has run, newest first. A session is matched by its
 * `terminalId`; the `registerId` fallback covers a drawer bound by hand on the
 * till form before the counter opened its own.
 */
export function sessionsOf(terminal: PosTerminal, rows: Register[] = registersStore.get()): Register[] {
  return rows
    .filter((r) => r.terminalId === terminal.id || (!r.terminalId && r.id === terminal.registerId))
    .sort((a, b) => b.openedAt.localeCompare(a.openedAt));
}

/** The one drawer that is currently open. At most one: a counter cannot count two floats. */
export const openSessionOf = (terminal: PosTerminal, rows: Register[] = registersStore.get()) =>
  sessionsOf(terminal, rows).find((r) => r.status === "open");

/** The drawer the last shift closed, for the "what happened last time" line. */
export const lastSessionOf = (terminal: PosTerminal, rows: Register[] = registersStore.get()) =>
  sessionsOf(terminal, rows)[0];

/**
 * The drawer a screen should show: the open one, or the last one closed. Used by
 * the setup table, where a till with no open shift still has a story to tell.
 */
export const findSession = (rows: Register[], terminal: PosTerminal) =>
  openSessionOf(terminal, rows) ?? lastSessionOf(terminal, rows);

/** The Register Sessions row this till balances against, if it has one. */
export const sessionOf = (terminal: PosTerminal): Register | undefined =>
  findSession(registersStore.get(), terminal);

export const shiftIsOpen = (terminal: PosTerminal) => Boolean(openSessionOf(terminal));

/** What should be in the drawer right now: float + cash taken ± the moves logged. */
export function expectedCash(session: Register): number {
  const moves = (session.moves ?? []).reduce(
    (sum, m) => sum + (m.kind === "in" ? m.amount : -m.amount),
    0,
  );
  return round2(session.float + session.cashSales + moves);
}

/**
 * Open the till's drawer for a shift: a new session row under the till's own
 * location. The float is what was actually counted, which is not necessarily the
 * figure configured on the till.
 *
 * Calling this while a shift is already open returns that shift untouched — the
 * counter has one drawer, and a double click must not create a second float.
 */
export function openShift(
  terminal: PosTerminal,
  cashierName: string,
  float = terminal.openingCash,
  actor = cashierName,
): Register {
  const existing = openSessionOf(terminal);
  if (existing) return existing;

  const branch = branchesStore.get().find((b) => b.name === terminal.branchName);
  const row: Register = {
    id: `rg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    terminalId: terminal.id,
    name: terminal.name,
    branchId: branch?.id ?? branchesStore.get()[0]?.id ?? "br-1",
    branchName: terminal.branchName,
    status: "open",
    openedBy: cashierName,
    openedAt: new Date().toISOString(),
    float,
    cashSales: 0,
    expectedCash: float,
    moves: [],
  };
  registersStore.add(row);
  // Point the till at the drawer it is currently balancing, so a reprint or a
  // lookup can find it without scanning every session ever opened.
  posTerminalsStore.update(terminal.id, { registerId: row.id });
  logPosEvent({
    terminal,
    kind: "shift-open",
    actor,
    amount: float,
    reference: row.id,
    detail: `Shift opened by ${cashierName} with a ${float} float.`,
  });
  return row;
}

/**
 * Cash in / cash out. The reason is kept: an unexplained drawer move is what an
 * audit asks about. Refused when no shift is open, because a move against no
 * session would belong to no one.
 */
export function recordCashMove(
  terminal: PosTerminal,
  kind: CashMove["kind"],
  amount: number,
  note?: string,
  actor = "",
): boolean {
  const session = openSessionOf(terminal);
  if (!session || !(amount > 0)) return false;
  const moves = [
    ...(session.moves ?? []),
    { at: new Date().toISOString(), kind, amount: round2(amount), note: note || undefined },
  ];
  registersStore.update(session.id, {
    moves,
    expectedCash: expectedCash({ ...session, moves }),
  });
  logPosEvent({
    terminal,
    kind: kind === "in" ? "cash-in" : "cash-out",
    actor: actor || session.openedBy,
    amount: round2(amount),
    reference: session.id,
    detail: note?.trim() ? note.trim() : kind === "in" ? "Cash put into the drawer." : "Cash taken out of the drawer.",
  });
  return true;
}

/**
 * Cash tendered at the counter, so the drawer expectation follows the sales.
 * Negative on a void, clamped at zero: a drawer cannot hold less than no cash,
 * and a negative figure would silently hide the discrepancy instead of showing it.
 */
export function recordCashSale(terminal: PosTerminal, amount: number) {
  const session = openSessionOf(terminal);
  if (!session) return;
  const cashSales = Math.max(0, round2(session.cashSales + amount));
  registersStore.update(session.id, {
    cashSales,
    expectedCash: expectedCash({ ...session, cashSales }),
  });
}

/**
 * Count the drawer and close the shift. The variance is stored rather than shown
 * and forgotten, because a difference is the thing a manager follows up. `counted`
 * is required: closing on the expected figure would make every shift balance on
 * paper and destroy the one control the drawer has.
 */
export function closeShift(
  terminal: PosTerminal,
  counted: number,
  closedBy = "",
): number | null {
  const session = openSessionOf(terminal);
  if (!session) return null;
  const expected = expectedCash(session);
  const variance = round2(counted - expected);
  registersStore.update(session.id, {
    status: "closed",
    expectedCash: expected,
    countedCash: round2(counted),
    variance,
    closedAt: new Date().toISOString(),
    closedBy: closedBy || session.openedBy,
  });
  logPosEvent({
    terminal,
    kind: "shift-close",
    actor: closedBy || session.openedBy,
    amount: variance,
    reference: session.id,
    detail:
      variance === 0
        ? `Drawer counted at ${round2(counted)} and balanced.`
        : `Drawer counted at ${round2(counted)}, ${variance > 0 ? "over" : "short"} by ${Math.abs(variance)}.`,
  });
  return variance;
}

// ---- Completing and voiding a sale -----------------------------------------

/** Whether this method is physical cash, and therefore has a drawer behind it. */
export function isCashMethod(method: string): boolean {
  const type = paymentTypesStore.get().find((t) => t.name === method);
  return type ? type.kind === "Cash" : method.trim().toLowerCase() === "cash";
}

export type PosSaleInput = {
  terminal: PosTerminal;
  receiptNo: string;
  lines: CartLine[];
  totals: PosTotals;
  customerName: string;
  cashierName: string;
  method: string;
  /**
   * The price list (`PriceChannelRow.code`) the line prices were taken from, decided
   * by lib/data/pricing.ts. Kept as a snapshot on the sale: tomorrow's rename or
   * retirement of that list must not rewrite what this customer was charged.
   */
  priceChannel?: string;
  /**
   * The attempt's own key. A retry after a dropped response, or a second tap on
   * a slow tablet, arrives with the same key and must not charge twice.
   */
  idempotencyKey?: string;
  /** Set whenever the sale belongs to somebody, which loyalty always does. */
  customerId?: string;
  /**
   * How the total was paid when it was paid with more than one thing — a card
   * and cash, points and a card, and so on. Omitted means `method` for the whole
   * total, which is how every till worked before stored value existed, so the
   * seeded history and the simple paths keep reading correctly.
   */
  tenders?: SaleTender[];
};

/** The money in a tender plan that is physical cash, and so belongs in the drawer. */
function cashOf(tenders: SaleTender[] | undefined, fallbackMethod: string, total: number): number {
  if (!tenders?.length) return isCashMethod(fallbackMethod) ? total : 0;
  return round2(
    tenders
      .filter((t) => !t.giftCardId && (t.points ?? 0) === 0 && isCashMethod(t.method))
      .reduce((sum, t) => sum + t.amount, 0),
  );
}

/** A tender plan's points, if it has one. */
const pointsInPlan = (tenders?: SaleTender[]) => tenders?.find((t) => (t.points ?? 0) > 0)?.points ?? 0;

/**
 * Everything about the money that must be true before a sale is written.
 *
 * Checked here, in full, and before the first write: a card that turns out to be
 * short after the sale row exists would leave the customer holding a receipt for
 * a payment that never happened, and the till holding no way to unsell it.
 */
export function assertTenders(totals: PosTotals, tenders: SaleTender[] | undefined, customerId?: string) {
  if (!tenders?.length) return;

  const paid = round2(tenders.reduce((sum, t) => sum + t.amount, 0));
  if (Math.abs(paid - totals.total) > 0.005) {
    throw new InventoryError(`The payments add up to ${paid.toFixed(2)}, but the sale is ${totals.total.toFixed(2)}.`);
  }

  for (const tender of tenders) {
    if (tender.amount <= 0) throw new InventoryError("A payment has to be for more than nothing.");
    if (tender.giftCardId) {
      const card = cardById(tender.giftCardId);
      if (!card) throw new InventoryError("That gift card is no longer in the app — nothing was sold.");
      const spendable = spendableOf(card);
      if (tender.amount > spendable) {
        throw new InventoryError(
          `${card.code} can pay ${spendable.toFixed(2)}, not ${tender.amount.toFixed(2)} — split the rest across another tender.`,
        );
      }
      continue;
    }
    const points = tender.points ?? 0;
    if (points > 0) {
      if (!customerId) throw new InventoryError("Points need a customer on the sale before they can be spent.");
      const settings = loyaltySettings();
      if (points < settings.minPointsToRedeem) {
        throw new InventoryError(`The minimum redemption is ${settings.minPointsToRedeem} points.`);
      }
      const allowed = redeemablePointsFor(customerId, totals.total);
      if (points > allowed) {
        throw new InventoryError(
          allowed <= 0
            ? "There are no points to spend on a sale this size."
            : `Only ${allowed} points can come off a sale of ${totals.total.toFixed(2)}.`,
        );
      }
    }
  }
}

/**
 * The last few attempts that were written, keyed by their idempotency key. A
 * retry is almost always seconds old, so a small recent window is enough in the
 * browser; the durable guarantee is a unique index on the column, which is what
 * holds when two devices race. Bounded so a long shift cannot grow it.
 */
const RECENT_SALE_KEYS = new Map<string, Sale>();
const RECENT_SALE_KEY_LIMIT = 500;

/**
 * Write the sale and move everything it touches, in one call: the sales row with
 * its lines, the branch stock, the movement log, the drawer and the audit trail.
 * Splitting these across the screen is how a sale ends up in one ledger and not
 * the other.
 */
export function recordPosSale(input: PosSaleInput): Sale {
  // A replay returns the sale it already wrote. Nothing is charged twice, and the
  // cashier sees the receipt they were waiting for instead of an error.
  if (input.idempotencyKey) {
    const seen = RECENT_SALE_KEYS.get(input.idempotencyKey);
    if (seen) return seen;
  }

  const { terminal, lines, totals } = input;
  const saleLines = saleLinesOf(lines);
  // Fail before the first write: a sale that cannot be covered by stock must
  // not leave a row, a receipt number or a half-moved ledger behind.
  assertSaleStock(terminal, saleLines);
  // Same rule for the money: card balances and point grants are checked here,
  // while a refusal still costs nothing.
  assertTenders(totals, input.tenders, input.customerId);
  // Earned points are computed before the row exists so the sale can carry the
  // number a later void has to take back.
  const earn = input.customerId ? pointsForSale(saleLines, totals.total) : null;
  const spend = pointsInPlan(input.tenders);
  const sale = salesStore.add({
    receiptNo: input.receiptNo,
    at: new Date().toISOString(),
    customerName: input.customerName,
    staffName: input.cashierName,
    branchName: terminal.branchName,
    channel: "in-store",
    items: lines.reduce((sum, l) => sum + l.quantity, 0),
    total: totals.total,
    method: input.method,
    status: "completed",
    terminalId: terminal.id,
    idempotencyKey: input.idempotencyKey,
    lines: saleLines,
    // The maths the sale was priced with, so the sales list and a later credit
    // note can show how the total was reached. `subtotal` is the gross of the
    // lines and `lineDiscount` what came off them — the same convention the
    // invoicing forms use, so the two never double-count a discount.
    subtotal: totals.gross,
    discount: 0,
    lineDiscount: totals.lineDiscount,
    taxRate: terminal.taxRate,
    tax: totals.tax,
    customerId: input.customerId,
    // Which list these line prices came from, written at the moment of sale.
    priceChannel: input.priceChannel,
    tenders: input.tenders,
    pointsEarned: earn?.points,
    pointsRedeemed: spend || undefined,
    pointsValue: spend ? valueOfPoints(spend) : undefined,
  }) as Sale;

  postSaleStock(terminal, input.receiptNo, input.cashierName, saleLines, -1);

  // Nothing below this point can reasonably fail: the balances were checked above,
  // so spending them here cannot half-apply a payment.
  for (const tender of input.tenders ?? []) {
    if (tender.giftCardId) {
      redeemGiftCard({
        cardId: tender.giftCardId,
        amount: tender.amount,
        actor: input.cashierName,
        receiptNo: input.receiptNo,
        terminalId: terminal.id,
      });
    } else if ((tender.points ?? 0) > 0 && input.customerId) {
      redeemPoints({
        customerId: input.customerId,
        points: tender.points ?? 0,
        actor: input.cashierName,
        receiptNo: input.receiptNo,
        terminalId: terminal.id,
      });
    }
  }

  // Only the cash share of the plan belongs in the drawer. A gift card was paid
  // for when it was issued, and points were never money at all — counting either
  // here would double the takings and break the shift count.
  const cash = cashOf(input.tenders, input.method, totals.total);
  if (cash > 0) recordCashSale(terminal, cash);

  if (earn?.points && input.customerId) {
    earnForSale({
      customerId: input.customerId,
      points: earn.points,
      actor: input.cashierName,
      receiptNo: input.receiptNo,
      terminalId: terminal.id,
    });
  }

  logPosEvent({
    terminal,
    kind: "sale",
    actor: input.cashierName,
    amount: totals.total,
    reference: input.receiptNo,
    detail: [
      `${lines.length} line${lines.length === 1 ? "" : "s"}`,
      tenderSummary(input.tenders, input.method),
      input.customerName,
      earn?.points ? `+${earn.points} pts` : "",
    ]
      .filter(Boolean)
      .join(" · "),
  });

  if (input.idempotencyKey) {
    RECENT_SALE_KEYS.set(input.idempotencyKey, sale);
    // Oldest first out of the map, so the window stays bounded without a sweep.
    if (RECENT_SALE_KEYS.size > RECENT_SALE_KEY_LIMIT) {
      const oldest = RECENT_SALE_KEYS.keys().next().value;
      if (oldest) RECENT_SALE_KEYS.delete(oldest);
    }
  }
  return sale;
}

/** What the payment panel put on the paper: one short line naming every tender. */
function tenderSummary(tenders: SaleTender[] | undefined, fallback: string): string {
  if (!tenders?.length) return fallback;
  return tenders
    .map((t) => (t.points ? `${t.points} pts` : `${t.giftCardId ? cardById(t.giftCardId)?.code ?? "card" : t.method} ${t.amount.toFixed(2)}`))
    .join(" + ");
}

/** Points as money, read through the same setting the redemption path uses. */
function valueOfPoints(points: number): number {
  return round2(points * loyaltySettings().pointValue);
}

/**
 * Reverse a completed sale. Nothing is deleted: the row keeps its number, the
 * stock goes back on the shelf, the drawer is reduced while the shift that took
 * the money is still open, and the reason is stored. Once the shift has closed,
 * the cash side is left to a paid-out adjustment — moving it into a closed
 * session would rewrite a count that was already signed off.
 */
export function voidPosSale(input: {
  saleId: string;
  actor: string;
  reason: string;
}): { ok: true; sale: Sale } | { ok: false; error: string } {
  const sale = salesStore.get().find((s) => s.id === input.saleId);
  if (!sale) return { ok: false, error: "That receipt is not in the sales list." };
  if (sale.status === "voided") return { ok: false, error: `${sale.receiptNo} is already voided.` };
  if (sale.status !== "completed") {
    return { ok: false, error: `${sale.receiptNo} is ${sale.status.replace("_", " ")} — only a completed sale can be voided here.` };
  }

  const terminal = sale.terminalId ? terminalById(sale.terminalId) : defaultTerminal();
  if (!terminal) return { ok: false, error: "The till that took this sale no longer exists." };

  salesStore.update(sale.id, {
    status: "voided",
    voidedAt: new Date().toISOString(),
    voidedBy: input.actor,
    voidReason: input.reason,
  });

  if (sale.lines?.length) {
    postSaleStock(terminal, sale.receiptNo, input.actor, sale.lines, 1);
  }
  // Every tender goes back where it came from. A card gets its money returned to
  // it rather than to the drawer — the customer paid with the card, and cash out
  // of a till against a card purchase is a refund the shop never agreed to.
  for (const tender of sale.tenders ?? []) {
    if (tender.giftCardId) {
      refundToCard({
        cardId: tender.giftCardId,
        amount: tender.amount,
        actor: input.actor,
        receiptNo: sale.receiptNo,
        note: `Voided sale ${input.reason}`,
      });
    }
  }
  const cash = cashOf(sale.tenders, sale.method, sale.total);
  if (cash > 0) recordCashSale(terminal, -cash);
  // The points side of the same decision: what the sale gave comes off, what it
  // spent goes back, so the customer is exactly where the receipt left them.
  reverseLoyaltyForVoid(sale);

  logPosEvent({
    terminal,
    kind: "void",
    actor: input.actor,
    amount: sale.total,
    reference: sale.receiptNo,
    detail: `Voided: ${input.reason}`,
  });
  return { ok: true, sale: { ...sale, status: "voided" } };
}

/** Completed sales this counter took today, newest first — what a void can pick from. */
export function todaysSalesFor(terminal: PosTerminal, rows: Sale[] = salesStore.get()): Sale[] {
  // Read during render, so the clock cannot be touched while prerendering: Next
  // would bake one day into the static HTML. The browser supplies the real date
  // on its first render, and the list only ever feeds the void dialog.
  if (typeof window === "undefined") return [];
  const today = new Date().toDateString();
  return rows
    .filter((s) => s.terminalId === terminal.id && new Date(s.at).toDateString() === today)
    .sort((a, b) => b.at.localeCompare(a.at));
}

// ---- Approval --------------------------------------------------------------

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Set the counter's approval PIN. Stored as a salted SHA-256 so the value is not
 * readable from the browser's memory; a production deployment moves both the
 * hash and the comparison to the server and uses Argon2id, because a four-digit
 * PIN is only a speed bump against an attacker holding the database.
 */
export async function setApprovalPin(terminal: PosTerminal, pin: string, actor = "POS setup"): Promise<boolean> {
  if (!/^\d{4,8}$/.test(pin)) return false;
  const salt =
    typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const hash = await sha256Hex(`${salt}:${pin}`);
  posTerminalsStore.update(terminal.id, { approvalPinSalt: salt, approvalPinHash: hash });
  logPosEvent({
    terminal,
    kind: "config",
    actor,
    reference: "approvalPinHash",
    detail: "Approval PIN set.",
  });
  return true;
}

export async function verifyApprovalPin(terminal: PosTerminal, pin: string): Promise<boolean> {
  if (!terminal.approvalPinHash || !terminal.approvalPinSalt) return false;
  const hash = await sha256Hex(`${terminal.approvalPinSalt}:${pin}`);
  return hash === terminal.approvalPinHash;
}

/**
 * A void inside the window is a correction the cashier can make alone; outside
 * it, or when the window is switched off, it needs the counter's PIN. The window
 * exists because the common void is a mis-ring seconds after the fact, and
 * stopping that would teach the crew to work around the control.
 */
export function voidNeedsApproval(terminal: PosTerminal, saleAt: string): boolean {
  if (!terminal.requireApproval) return false;
  if (terminal.voidWindowMinutes <= 0) return true;
  const ageMinutes = (Date.now() - new Date(saleAt).getTime()) / 60_000;
  return ageMinutes > terminal.voidWindowMinutes;
}

/** Cash leaving the drawer above the limit is the move most worth a second pair of eyes. */
export function cashOutNeedsApproval(terminal: PosTerminal, amount: number): boolean {
  if (!terminal.requireApproval) return false;
  return terminal.cashOutLimit <= 0 || amount > terminal.cashOutLimit;
}

// ---- Held sales ------------------------------------------------------------

/** A parked basket keeps its lines; the counter only holds so many before it must be cleared. */
const HOLD_LIMIT = 20;

export const posHoldsStore = createCollection<PosHold>([]);

const holdIsLive = (hold: PosHold, terminal: PosTerminal) => {
  if (terminal.holdExpiryMinutes <= 0) return true;
  return Date.now() - new Date(hold.at).getTime() < terminal.holdExpiryMinutes * 60_000;
};

/** Parked sales for this counter, newest first, expired ones dropped. */
export function holdsOf(terminal: PosTerminal, rows: PosHold[] = posHoldsStore.get()): PosHold[] {
  return rows
    .filter((h) => h.terminalId === terminal.id && holdIsLive(h, terminal))
    .sort((a, b) => b.at.localeCompare(a.at));
}

/** Park the basket. Returns null when the counter already has its limit of holds. */
export function holdCart(input: {
  terminal: PosTerminal;
  cashierName: string;
  customerName: string;
  lines: CartLine[];
}): PosHold | null {
  const live = holdsOf(input.terminal);
  // Expired rows are dropped on the way in, so an abandoned cart cannot keep a
  // hold slot forever.
  for (const hold of posHoldsStore.get()) {
    if (hold.terminalId === input.terminal.id && !holdIsLive(hold, input.terminal)) {
      posHoldsStore.remove(hold.id);
    }
  }
  if (live.length >= HOLD_LIMIT) return null;

  const hold = posHoldsStore.add({
    terminalId: input.terminal.id,
    terminalName: input.terminal.name,
    number: Math.max(0, ...live.map((h) => h.number)) + 1,
    at: new Date().toISOString(),
    cashierName: input.cashierName,
    customerName: input.customerName,
    lines: input.lines,
  }) as PosHold;

  logPosEvent({
    terminal: input.terminal,
    kind: "hold",
    actor: input.cashierName,
    reference: `hold-${hold.number}`,
    detail: `Sale held with ${input.lines.length} line${input.lines.length === 1 ? "" : "s"}.`,
  });
  return hold;
}

/** Take a held sale back, removing it from the list. The caller gets the lines to reload. */
export function resumeHold(holdId: string, actor: string): PosHold | undefined {
  const hold = posHoldsStore.get().find((h) => h.id === holdId);
  if (!hold) return undefined;
  posHoldsStore.remove(hold.id);
  const terminal = posTerminalsStore.get().find((t) => t.id === hold.terminalId);
  if (terminal) {
    logPosEvent({
      terminal,
      kind: "resume",
      actor,
      reference: `hold-${hold.number}`,
      detail: `Held sale recalled with ${hold.lines.length} line${hold.lines.length === 1 ? "" : "s"}.`,
    });
  }
  return hold;
}

export function discardHold(holdId: string, actor: string): boolean {
  const hold = posHoldsStore.get().find((h) => h.id === holdId);
  if (!hold) return false;
  posHoldsStore.remove(hold.id);
  const terminal = posTerminalsStore.get().find((t) => t.id === hold.terminalId);
  if (terminal) {
    logPosEvent({
      terminal,
      kind: "hold",
      actor,
      reference: `hold-${hold.number}`,
      detail: "Held sale discarded without being charged.",
    });
  }
  return true;
}

/**
 * Stock on hand at the till's own location, which is what a cashier may sell.
 * Falls back to the product's total when the branch has no stock row yet, so a
 * catalog that was never received into this warehouse still sells.
 */
export function stockAt(terminal: PosTerminal, productId: string): number {
  const branch = branchesStore.get().find((b) => b.name === terminal.branchName);
  if (branch) {
    const row = stockStore.get().find((s) => s.productId === productId && s.branchId === branch.id);
    if (row) return row.onHand;
  }
  return productsStore.get().find((p) => p.id === productId)?.stock ?? 0;
}
