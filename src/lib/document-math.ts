// Document arithmetic — for the PREVIEW under a form, and for nothing else.
//
// WHY THIS FILE IS HONEST ABOUT WHAT IT IS
//   Every screen used to compute its own totals from a client-side store, and those totals
//   were what got saved. That is gone: the server derives the money. A purchase invoice body
//   carries unit costs and nothing else; a sale body carries no price at all. What is left
//   here is a projection of the lines the operator is typing, drawn under the form so they
//   can see the document add up while they type it.
//
// THE RULE THIS FILE OBEYS
//   Nothing produced here is submitted, and nothing here is authoritative. The stored figure
//   comes back from the server (or from the sales list DTO) as a decimal string and is
//   formatted from that string. If a preview and a stored total ever disagree, the preview is
//   wrong by definition — it is built from numbers typed into a browser.
//
// WHY NUMBERS AND NOT DECIMAL STRINGS
//   Inputs are already JS numbers: they come from `<input type="number">` controls bound to
//   react-hook-form, and there is no decimal type in this stack without adding a dependency.
//   Rounding at this boundary (`roundMoney`, two decimals) keeps the preview from showing
//   19.999999999996, which is what a float accumulation without rounding looks like.

import { roundMoney } from "@/lib/utils"

export type DiscountMode = "amount" | "percent"

/** One editable line: what the operator typed. */
export type LineInput = {
  quantity: number
  unitCost: number
  discount?: number
  discountMode?: DiscountMode
}

/**
 * One line's money: before its own discount, the discount itself, and after it.
 *
 * A percentage discount is taken off the line's own amount, not off the document — that is
 * the promise the discount cell makes when its unit chip says "%".
 */
export function lineTotal(line: LineInput): { gross: number; discount: number; net: number } {
  const gross = roundMoney((line.quantity || 0) * (line.unitCost || 0))
  const raw = line.discount || 0
  const discount =
    line.discountMode === "percent" ? roundMoney((gross * raw) / 100) : roundMoney(Math.min(raw, gross))
  return { gross, discount, net: roundMoney(gross - discount) }
}

/** The document's lines added up, split into what was typed and what its discounts took off. */
export function linesSummary(lines: LineInput[]): { gross: number; itemDiscount: number; net: number } {
  let gross = 0
  let itemDiscount = 0
  for (const line of lines) {
    const one = lineTotal(line)
    gross = roundMoney(gross + one.gross)
    itemDiscount = roundMoney(itemDiscount + one.discount)
  }
  return { gross, itemDiscount, net: roundMoney(gross - itemDiscount) }
}

export type DocumentTotalsInput = {
  subtotal: number
  itemDiscount?: number
  discountMode?: DiscountMode
  discount?: number
  taxRate?: number
  freight?: number
  /** True when the prices already contain the tax, so it is carved out rather than added. */
  inclusive?: boolean
}

/**
 * The whole document: subtotal, both kinds of discount, freight, tax and the payable total.
 *
 * Order is the paper's: line discounts, then the document discount on what is left, then
 * freight, then tax. Tax has two shapes — `inclusive` carves the tax back out of the net so
 * the shelf price is what the customer was promised, exclusive adds it on.
 */
export function documentTotals(input: DocumentTotalsInput): {
  subtotal: number
  itemDiscount: number
  discount: number
  freight: number
  tax: number
  total: number
} {
  const subtotal = roundMoney(input.subtotal || 0)
  const itemDiscount = roundMoney(input.itemDiscount || 0)
  const afterItems = roundMoney(subtotal - itemDiscount)
  const rawDocumentDiscount = input.discount || 0
  const discount = roundMoney(
    input.discountMode === "percent"
      ? (afterItems * rawDocumentDiscount) / 100
      : Math.min(rawDocumentDiscount, afterItems),
  )
  const freight = roundMoney(input.freight || 0)
  const base = roundMoney(afterItems - discount + freight)
  const rate = Math.max(0, input.taxRate || 0)

  if (input.inclusive) {
    const tax = roundMoney(base - base / (1 + rate / 100))
    return { subtotal, itemDiscount, discount, freight, tax, total: base }
  }
  const tax = roundMoney((base * rate) / 100)
  return { subtotal, itemDiscount, discount, freight, tax, total: roundMoney(base + tax) }
}
