// The counter layer: the tills a shop has, who may stand behind each one, and the
// drawer session each till balances against.
//
// A till (`PosTerminal`) is a physical place, not an app-wide preference, so
// everything that differs between two counters lives on its row: the paper roll,
// the tax charged, the receipt sequence, the float, and which of the staff may run
// it. The rules are only worth configuring because the till enforces them — see
// components/pos/pos-screen.tsx, which reads them on every action.
//
// The drawer itself is a Register Sessions row. It is not duplicated here: a till
// points at one with `registerId`, so the count the cashier enters at close time is
// the same number the Register Sessions screen shows.

import { branchesStore, registersStore, staffStore } from "@/lib/data/collections";
import { createCollection } from "@/lib/data/store";
import type { CashMove, PosPrintFlags, PosTerminal, Register } from "@/types";

/** Option value for a till that has no drawer session yet. */
export const NO_REGISTER = "none";

export const posTerminalsStore = createCollection<PosTerminal>([
  {
    id: "pos-main",
    name: "Main counter",
    active: true,
    format: "thermal-80",
    printOnSale: true,
    taxRate: 15,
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

export const terminalName = (id?: string) => terminalById(id).name;

/** The visibility switches, copied onto a document so its paper never changes. */
export const printFlagsOf = (t: PosTerminal): PosPrintFlags => ({
  logo: t.showLogo,
  tin: t.showTin,
  taxLines: t.showTaxLines,
  sku: t.showItemsCode,
  cashier: t.showCashier,
  barcode: t.showBarcode,
});

/**
 * The next receipt number, moving this till's own counter on. The sequence belongs
 * to a counter — two registers must never share one — so it is stored per row.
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
  terminal.requireCustomer || (terminal.customerRequiredAbove > 0 && total > terminal.customerRequiredAbove);

/** Most that may come off one line, in money, given the till's percentage ceiling. */
export const discountCeiling = (terminal: PosTerminal, lineGross: number) =>
  (lineGross * terminal.maxDiscountPercent) / 100;

// ---- The drawer ------------------------------------------------------------

/** The Register Sessions row this till balances against, from rows you subscribe to. */
export const findSession = (rows: Register[], terminal: PosTerminal) =>
  rows.find((r) => r.id === terminal.registerId && r.id !== NO_REGISTER);

/** The Register Sessions row this till balances against, if it has one. */
export const sessionOf = (terminal: PosTerminal): Register | undefined =>
  findSession(registersStore.get(), terminal);

export const shiftIsOpen = (terminal: PosTerminal) => sessionOf(terminal)?.status === "open";

/** What should be in the drawer right now: float + cash taken ± the moves logged. */
export function expectedCash(session: Register): number {
  const moves = (session.moves ?? []).reduce(
    (sum, m) => sum + (m.kind === "in" ? m.amount : -m.amount),
    0,
  );
  return session.float + session.cashSales + moves;
}

/**
 * Open the till's drawer for a shift: a session if the till has one, otherwise a
 * new one under the till's own location. The float is what was actually counted,
 * which is not necessarily the figure configured on the till. Returns the session
 * so the caller can say what happened without reading the store again.
 */
export function openShift(terminal: PosTerminal, cashierName: string, float = terminal.openingCash): Register {
  const existing = sessionOf(terminal);
  const now = new Date().toISOString();
  if (existing) {
    registersStore.update(existing.id, {
      status: "open",
      openedBy: cashierName,
      openedAt: now,
      float,
      cashSales: 0,
      expectedCash: float,
      moves: [],
    });
    return { ...existing, status: "open", openedBy: cashierName, openedAt: now, float, cashSales: 0, expectedCash: float, moves: [] };
  }
  const branch = branchesStore.get().find((b) => b.name === terminal.branchName);
  const row: Register = {
    id: `rg-${Date.now()}`,
    name: terminal.name,
    branchId: branch?.id ?? "br-1",
    branchName: terminal.branchName,
    status: "open",
    openedBy: cashierName,
    openedAt: now,
    float,
    cashSales: 0,
    expectedCash: float,
    moves: [],
  };
  registersStore.add(row);
  // Point the till at its drawer so the next shift reuses this session row.
  posTerminalsStore.update(terminal.id, { registerId: row.id });
  return row;
}

/** Cash in / cash out. The reason is kept: an unexplained drawer move is what an audit asks about. */
export function recordCashMove(
  terminal: PosTerminal,
  kind: CashMove["kind"],
  amount: number,
  note?: string,
) {
  const session = sessionOf(terminal);
  if (!session || amount <= 0) return false;
  const moves = [...(session.moves ?? []), { at: new Date().toISOString(), kind, amount, note: note || undefined }];
  registersStore.update(session.id, {
    moves,
    expectedCash: expectedCash({ ...session, moves }),
  });
  return true;
}

/** Cash tendered at the counter, so the drawer expectation follows the sales. */
export function recordCashSale(terminal: PosTerminal, amount: number) {
  const session = sessionOf(terminal);
  if (!session) return;
  registersStore.update(session.id, {
    cashSales: session.cashSales + amount,
    expectedCash: expectedCash({ ...session, cashSales: session.cashSales + amount }),
  });
}

/**
 * Count the drawer and close the shift. The variance is stored rather than shown
 * and forgotten, because a difference is the thing a manager follows up.
 */
export function closeShift(terminal: PosTerminal, counted: number): number | null {
  const session = sessionOf(terminal);
  if (!session) return null;
  const expected = expectedCash(session);
  const variance = Math.round((counted - expected) * 100) / 100;
  registersStore.update(session.id, {
    status: "closed",
    expectedCash: expected,
    countedCash: counted,
    variance,
    closedAt: new Date().toISOString(),
  });
  return variance;
}
