// Document numbering, tax and payment terms. Every document form asks here
// instead of carrying its own "QTN-2026-" literal, so the rules live in one place
// (Settings → Documents) and the next number survives the session.

import { createCollection } from "@/lib/data/store";
import type { DocumentSettings } from "@/types";

export const documentSettingsStore = createCollection<DocumentSettings>([
  {
    id: "document-settings",
    quotationPrefix: "QTN",
    quotationNext: 412,
    invoicePrefix: "INV",
    invoiceNext: 1180,
    orderPrefix: "PO",
    orderNext: 3124,
    billPrefix: "BILL",
    billNext: 246,
    purchaseInvoicePrefix: "PINV",
    purchaseInvoiceNext: 1020,
    giftCardPrefix: "GC",
    giftCardNext: 1004,
    stockReturnPrefix: "RET",
    stockReturnNext: 5200,
    purchaseReturnPrefix: "RTN",
    purchaseReturnNext: 310,
    adjustmentPrefix: "ADJ",
    adjustmentNext: 2200,
    transferPrefix: "TRF",
    transferNext: 1500,
    countPrefix: "CNT",
    countNext: 3200,
    useYear: true,
    padding: 4,
    taxLabel: "VAT",
    defaultTaxRate: 15,
    // Defaults into the shared VAT master (ids as seeded in mock.ts): sale
    // documents preselect Standard, purchase documents the reclaimable input
    // type. Both are editable on the VAT types screen and in Settings →
    // Documents; this row is the one source either editor writes.
    defaultSaleVatId: "vat-1",
    defaultPurchaseVatId: "vat-5",
    taxInclusive: false,
    customerTermsDays: 30,
    supplierTermsDays: 30,
    invoiceFooter:
      "Goods sold are exchangeable within 7 days with the receipt. Payment is due by the date shown above.",
  },
]);

export type DocumentKind =
  | "quotation"
  | "invoice"
  | "order"
  | "bill"
  | "purchaseInvoice"
  | "giftCard"
  | "stockReturn"
  | "purchaseReturn"
  | "adjustment"
  | "transfer"
  | "count";

const COUNTERS: Record<
  DocumentKind,
  { prefix: keyof DocumentSettings; next: keyof DocumentSettings; label: string }
> = {
  quotation: { prefix: "quotationPrefix", next: "quotationNext", label: "Quotation" },
  invoice: { prefix: "invoicePrefix", next: "invoiceNext", label: "Invoice" },
  order: { prefix: "orderPrefix", next: "orderNext", label: "Purchase order" },
  bill: { prefix: "billPrefix", next: "billNext", label: "Supplier bill" },
  purchaseInvoice: { prefix: "purchaseInvoicePrefix", next: "purchaseInvoiceNext", label: "Purchase invoice" },
  giftCard: { prefix: "giftCardPrefix", next: "giftCardNext", label: "Gift card" },
  stockReturn: { prefix: "stockReturnPrefix", next: "stockReturnNext", label: "Sale return" },
  purchaseReturn: { prefix: "purchaseReturnPrefix", next: "purchaseReturnNext", label: "Purchase return" },
  adjustment: { prefix: "adjustmentPrefix", next: "adjustmentNext", label: "Stock adjustment" },
  transfer: { prefix: "transferPrefix", next: "transferNext", label: "Stock transfer" },
  count: { prefix: "countPrefix", next: "countNext", label: "Stock count" },
};

/** The one settings row. */
export function documentSettings(): DocumentSettings {
  return documentSettingsStore.get()[0];
}

/**
 * The next reference for a document type, e.g. `QTN-2026-0412`, and the counter
 * moves on. Call it when the document is actually saved: asking for a preview and
 * then not saving still burns the number, which is exactly what an auditor would
 * expect from a document sequence but not from a form field.
 */
export function nextDocumentRef(kind: DocumentKind): string {
  const settings = documentSettings();
  const { prefix: prefixKey, next: nextKey } = COUNTERS[kind];
  const prefix = String(settings[prefixKey]);
  const next = Number(settings[nextKey]);
  const number = String(next).padStart(settings.padding, "0");
  const ref = settings.useYear
    ? `${prefix}-${new Date().getFullYear()}-${number}`
    : `${prefix}-${number}`;
  documentSettingsStore.update(settings.id, { [nextKey]: next + 1 } as Partial<DocumentSettings>);
  return ref;
}

/**
 * Date `days` from today, in the yyyy-mm-dd the date inputs use.
 *
 * Forms call this while building defaultValues, i.e. during render, and a Client
 * Component must not read the clock there: Next would bake one date into the
 * prerendered HTML and warn about the unstable value. So the server renders an
 * empty value and the browser's first real render — when useForm actually reads
 * these defaults — supplies the date.
 */
export function dueDateFrom(days: number): string {
  if (typeof window === "undefined") return "";
  const at = new Date();
  at.setDate(at.getDate() + (Number.isFinite(days) ? days : 0));
  return at.toISOString().slice(0, 10);
}

/** A discount is either a money amount or a percentage, on a line or on the whole document. */
export type DiscountMode = "amount" | "percent";

export const DISCOUNT_MODES: { value: DiscountMode; label: string }[] = [
  { value: "amount", label: "Amount" },
  { value: "percent", label: "Percent" },
];

type Line = {
  quantity: number;
  unitCost: number;
  discount?: number;
  discountMode?: DiscountMode;
};

/**
 * One line on its own: quantity × price, less the discount typed against that
 * line. A percentage line discount is a share of that line's gross, so two lines
 * at 10% off are not the same as 10% off the document when their prices differ.
 */
export function lineTotal(line: Line): { gross: number; off: number; net: number } {
  const gross = (Number(line.quantity) || 0) * (Number(line.unitCost) || 0);
  const typed = Number(line.discount) || 0;
  const off =
    line.discountMode === "percent" ? (gross * typed) / 100 : Math.min(typed, gross);
  return { gross: round2(gross), off: round2(off), net: round2(gross - off) };
}

/** Totals across every line, before any document-level discount. */
export function linesSummary(lines: Line[]): { gross: number; itemDiscount: number; net: number } {
  let gross = 0;
  let off = 0;
  for (const line of lines) {
    const t = lineTotal(line);
    gross += t.gross;
    off += t.off;
  }
  return { gross: round2(gross), itemDiscount: round2(off), net: round2(gross - off) };
}

/**
 * The document maths, in the order an invoice reads:
 *   lines gross → less item discounts → less the document discount → plus freight
 *   → plus tax. When prices are typed tax-inclusive the tax is carved back out of
 *   the net instead of added on top, and the total stays what was typed.
 */
export function documentTotals(input: {
  subtotal: number;
  itemDiscount?: number;
  discountMode?: DiscountMode;
  discount?: number;
  taxRate?: number;
  inclusive?: boolean;
  freight?: number;
}): {
  subtotal: number;
  itemDiscount: number;
  discount: number;
  net: number;
  tax: number;
  freight: number;
  total: number;
} {
  const subtotal = round2(input.subtotal);
  const itemDiscount = round2(Math.min(input.itemDiscount ?? 0, subtotal));
  const afterItems = subtotal - itemDiscount;
  const typed = Number(input.discount) || 0;
  const discount = round2(
    input.discountMode === "percent"
      ? (afterItems * typed) / 100
      : Math.min(typed, afterItems),
  );
  const freight = round2(input.freight ?? 0);
  const net = afterItems - discount + freight;
  const rate = (Number(input.taxRate) || 0) / 100;
  const tax = input.inclusive ? round2(net - net / (1 + rate)) : round2(net * rate);
  const total = input.inclusive ? round2(net) : round2(net + tax);
  return { subtotal, itemDiscount, discount, net: round2(net), tax, freight, total };
}

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
