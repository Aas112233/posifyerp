// Units of measure — the one place a quantity changes unit.
//
// The ledger stores BASE units and nothing else: stock_levels.on_hand,
// stock_movements.quantity and every document line's `quantity` are counts of
// the product's base unit. A line typed "2 Carton" carries the fraction it was
// typed under (24) so the paper can say "2 Carton ×24" and so the base figure
// can be reproduced years later — but the stored number is 48.
//
// Two rules make that safe, and both live here rather than in the screens:
//
// 1. Multiplication happens ONCE, on the way in (`toBase`). A form that
//    pre-multiplies and a service that multiplies again turns 48 into 1152.
// 2. Division never happens. `25 ÷ 24 = 1.0417` is not a quantity anyone can
//    type back, so display DECOMPOSES into whole packs plus a base remainder
//    (`fromBase` → "1 ctn + 1 pc"). Rounding a quotient is how a stock list
//    starts disagreeing with the shelf.
//
// Fractions are snapshot onto the document line. If a supplier changes a
// carton from 24 to 12 next year, every earlier line still divides by 24,
// because it carries its own copy. The product's fraction is only ever used
// for lines being typed now.

import type { Product, ProductUnit } from "@/types";

/** numeric(14,3) in db/schema.sql — the scale every quantity is stored at. */
export const QTY_SCALE = 1000;
/** numeric(14,6): a derived rate, never a document figure. */
export const RATE_SCALE = 1_000_000;

export const round3 = (value: number) => Math.round(value * QTY_SCALE) / QTY_SCALE;
export const round6 = (value: number) => Math.round(value * RATE_SCALE) / RATE_SCALE;

/** A fraction is a multiplier: never zero, never negative, never NaN. */
export function normalizeFraction(fraction?: number | null): number {
  return typeof fraction === "number" && Number.isFinite(fraction) && fraction > 0 ? fraction : 1;
}

/**
 * Typed quantity → base quantity. The ONLY multiplication in the app.
 * `fraction` comes from the line's snapshot, not from the product.
 */
export function toBase(quantity: number, fraction?: number | null): number {
  const qty = Number.isFinite(quantity) ? quantity : 0;
  return round3(qty * normalizeFraction(fraction));
}

/**
 * Base quantity → whole packs plus what is left over, in base units.
 * Never a rounded quotient: 25 of 24 is "1 pack + 1", not "1.042 packs".
 * Negative quantities keep their sign (a ledger delta reads as a delta).
 */
export function fromBase(
  baseQty: number,
  fraction?: number | null,
): { whole: number; remainder: number } {
  const f = normalizeFraction(fraction);
  const value = round3(Number.isFinite(baseQty) ? baseQty : 0);
  if (f === 1) return { whole: value, remainder: 0 };

  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  // The epsilon absorbs 0.9999999-style float noise before flooring, so 24
  // exactly is one pack rather than "0 packs + 24".
  const whole = Math.floor(abs / f + 1e-9);
  const remainder = round3(abs - whole * f);
  return {
    whole: sign * whole,
    remainder: sign * (Math.abs(remainder) < 1e-9 ? 0 : remainder),
  };
}

/**
 * Base quantity as a single number in `fraction` units. LOSSY by definition —
 * 25 ÷ 24 — so it is only for inputs and sort keys that need one number.
 * Anything a human reads should use formatQty, which keeps the remainder.
 */
export function displayQty(baseQty: number, fraction?: number | null): number {
  return round3((Number.isFinite(baseQty) ? baseQty : 0) / normalizeFraction(fraction));
}

/** Drop float tails without turning 12 into "12.000". */
const trim = (value: number) => String(Number(value.toFixed(3)));

/** What a base quantity was counted in: the unit it was typed in, and the base. */
export type QtyUnits = {
  /** The unit the line was typed in ("Carton"); absent means base. */
  unitName?: string;
  unitCode?: string;
  /** How many base units that unit holds (24). 1 or absent means base. */
  fraction?: number | null;
  /** The product's base unit ("Piece"), for the remainder and the 1× case. */
  baseUnitName?: string;
  baseUnitCode?: string;
};

/**
 * "2 ctn" / "1 ctn + 1 pc" / "48 pc". The only way a stored quantity becomes
 * text. Reading a document line's snapshot (not the product) is what keeps a
 * reprint identical to the original after a unit or fraction change.
 */
export function formatQty(baseQty: number, units: QtyUnits = {}): string {
  const value = round3(Number.isFinite(baseQty) ? baseQty : 0);
  // Each part carries its own sign: "-1 Carton - 1 Piece" is -25, whereas
  // prefixing the whole string would read "-1 Carton + 1 Piece" = -23.
  const negative = value < 0;
  const sign = negative ? "-" : "";
  const magnitude = Math.abs(value);

  const baseName = units.baseUnitName ?? units.unitName ?? "";
  const baseLabel = baseName ? ` ${baseName}` : "";
  const f = normalizeFraction(units.fraction);
  if (f === 1) return `${sign}${trim(magnitude)}${baseLabel}`;

  const { whole, remainder } = fromBase(magnitude, f);
  const typedLabel = units.unitName ? ` ${units.unitName}` : "";
  const parts: string[] = [];
  if (whole !== 0) parts.push(`${trim(whole)}${typedLabel}`);
  if (remainder !== 0) parts.push(`${trim(remainder)}${baseLabel}`);
  if (parts.length === 0) return `0${baseLabel}`;
  // "-1 Carton - 1 Piece" is -25; "-1 Carton + 1 Piece" would read as -23.
  return negative ? `-${parts.join(" - ")}` : parts.join(" + ");
}

/** The same reading for a document line that already carries its snapshot. */
export function formatLineQty(line: {
  quantity: number;
  unitName?: string;
  fraction?: number | null;
  baseUnitName?: string;
}): string {
  return formatQty(line.quantity, {
    unitName: line.unitName,
    fraction: line.fraction,
    baseUnitName: line.baseUnitName,
  });
}

/**
 * The unit fields a document line must carry, taken from the product as it is
 * NOW. Whatever changes later, the line keeps this copy — that is the whole
 * point: a line is a statement about the past, the product is a statement
 * about today.
 */
export type UnitSnapshot = {
  unitName: string;
  unitCode: string;
  fraction: number;
  baseUnitName: string;
  baseUnitCode: string;
};

function baseRowOf(product: Pick<Product, "unitName" | "productUnits">): ProductUnit | undefined {
  return (product.productUnits ?? []).find((u) => u.unitName === product.unitName);
}

/**
 * Snapshot for one line. An unknown unit name falls back to the base unit
 * rather than silently multiplying by 1 under a label that says "Carton" —
 * a mislabelled line is worse than a refused one, but the caller validates
 * the name separately; here the base is the safe reading.
 */
export function unitSnapshot(
  product: Pick<Product, "unitName" | "productUnits">,
  unitName?: string,
): UnitSnapshot {
  const base = baseRowOf(product);
  const baseUnitName = product.unitName;
  const baseUnitCode = base?.unitCode ?? "";

  if (!unitName || unitName === baseUnitName) {
    return { unitName: baseUnitName, unitCode: baseUnitCode, fraction: 1, baseUnitName, baseUnitCode };
  }

  const picked = (product.productUnits ?? []).find((u) => u.unitName === unitName);
  if (!picked) {
    return { unitName: baseUnitName, unitCode: baseUnitCode, fraction: 1, baseUnitName, baseUnitCode };
  }
  return {
    unitName: picked.unitName,
    unitCode: picked.unitCode || "",
    fraction: normalizeFraction(picked.fraction),
    baseUnitName,
    baseUnitCode,
  };
}

/**
 * Money per base unit, for valuation and margin — a DERIVED projection.
 *
 * Never let this reconstruct a document: 20.00 ÷ 24 = 0.833333… and any
 * rounding of it leaves the receipt short. The line's amount is the truth;
 * this is what the stock ledger and the margin report read.
 */
export function baseRate(amount: number, baseQty: number): number {
  if (!Number.isFinite(amount) || !Number.isFinite(baseQty) || baseQty === 0) return 0;
  return round6(amount / baseQty);
}

/**
 * Why a product's base unit may not change once it holds stock.
 *
 * `on_hand` is a count of the base unit. Swap Piece for Kilogram and every
 * stored 48 silently becomes 48 kilograms — the ledger would be re-labelled,
 * not converted. Re-basing is a migration (new product, or an explicit
 * conversion document), never an edit on the product form.
 * Returns the reason, or null when the change is still safe.
 */
export function baseUnitChangeError(
  current: string,
  next: string,
  hasHistory: boolean,
): string | null {
  if (!next || next === current) return null;
  if (!hasHistory) return null;
  return `This product already holds stock counted in ${current}. Changing its base unit would re-label every existing quantity, so it is locked — create a new product instead.`;
}
