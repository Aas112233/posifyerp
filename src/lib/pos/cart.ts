// The maths a sale is priced with, and nothing else.
//
// WHY THIS FILE EXISTS
//   These helpers lived in `src/lib/data/pos.ts`, a file that also held the demo's seeded
//   terminals, drawers and stock. The seed is gone; the arithmetic survives, because it is
//   pure — every input arrives as an argument and nothing here knows a database or a store.
//
// WHAT THIS IS NOT
//   It is not the authority on what a sale cost. `POST /api/v1/sales` derives the price, the
//   tax, the rounding and the receipt number itself, and its answer is the legal document.
//   `posTotals` exists so the cashier sees a total BEFORE pressing the button — a preview.
//   If this preview and the receipt ever disagree, the receipt wins and this file is wrong.
//
// NUMBERS, NOT STRINGS, ON PURPOSE
//   Everything here works on JS numbers because it is display arithmetic over values the
//   user is typing right now: a quantity keystroke, a discount, a tax rate. The boundary
//   rules (money is a string) apply to values that cross the network, and none of these do.
//   `round2` after every step keeps cent-scale exact, and the tax carving matches what the
//   server does so the preview does not drift from the paper.

import type { CartLine } from "@/types";

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export function roundToIncrement(total: number, increment: number): number {
  if (!increment || increment <= 0) return round2(total);
  return round2(Math.round(total / increment) * increment);
}

/** Most that may come off one line, in money, given the till's percentage ceiling. */
export const discountCeiling = (till: { maxDiscountPercent: number }, lineGross: number) =>
  round2((lineGross * till.maxDiscountPercent) / 100);

/** True when this total may not be taken anonymously. */
export const needsCustomer = (
  terminal: { requireCustomer: boolean; customerRequiredAbove: number },
  total: number,
) => terminal.requireCustomer || (terminal.customerRequiredAbove > 0 && total > terminal.customerRequiredAbove);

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
 * The one place a counter total is calculated. When the catalog is priced tax-inclusive the
 * tax is carved back out of the net and the total stays what the shelf label says; otherwise
 * it is added on top. Cash rounding is applied last, to the grand total, and the amount it
 * moved is kept so the drawer count can be reconciled against a receipt that does not add up
 * to the penny.
 *
 * The rate, the tax treatment and the rounding arrive from `GET /api/v1/pos/context` as
 * decimal strings, so this takes the three numbers it needs rather than a whole terminal
 * object: a display preview must not require a terminal row to compute a figure.
 */
export function posTotals(
  pricing: { taxRate: number; taxInclusive: boolean; roundingIncrement: number },
  lines: CartLine[],
): PosTotals {
  const gross = round2(lines.reduce((sum, l) => sum + l.price * l.quantity, 0));
  const lineDiscount = round2(
    lines.reduce((sum, l) => sum + Math.min(Math.max(l.discount, 0), l.price * l.quantity), 0),
  );
  const net = round2(gross - lineDiscount);
  const rate = Math.max(0, pricing.taxRate) / 100;
  const tax = pricing.taxInclusive ? round2(net - net / (1 + rate)) : round2(net * rate);
  const beforeRounding = pricing.taxInclusive ? net : round2(net + tax);
  const total = roundToIncrement(beforeRounding, pricing.roundingIncrement);
  return { gross, lineDiscount, net, tax, rounding: round2(total - beforeRounding), total };
}
