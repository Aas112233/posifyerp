// The printing layer: the company block a document is headed with, the till rules
// that decide what a receipt looks like, and the issued documents themselves.
//
// Documents store their own copy of everything they show. That is the whole point
// of this module — a receipt or invoice that was already handed over must read the
// same tomorrow even after the product, customer or footer text changes, and it is
// what lets a reprint reproduce the original instead of the current data.

import { createCollection } from "@/lib/data/store";
import { defaultTerminal, printFlagsOf, terminalById } from "@/lib/data/pos";
import type { CompanyProfile, PrintDocument, PrintDocumentLine, PrintFormat } from "@/types";

export const companyStore = createCollection<CompanyProfile>([
  {
    id: "company",
    name: "Posify Demo Trading",
    legalName: "Posify Demo Trading PLC",
    address: "Bole Road, Addis Ababa",
    phone: "+251 11 000 0000",
    email: "hello@posify.example",
    tin: "0012345678",
    vatNumber: "VAT-0012345678",
    bankDetails: "Commercial Bank of Ethiopia · A/C 1000 2345 6789 · Posify Demo Trading",
    logoUrl: "",
  },
]);

export const documentsStore = createCollection<PrintDocument>([]);

export const company = () => companyStore.get()[0];

/** Layout widths in mm, used by the print stylesheet's @page rule. */
export const PAPER_WIDTH: Record<PrintFormat, number> = {
  "thermal-80": 80,
  "thermal-58": 58,
  a4: 210,
};

export const isThermal = (format: PrintFormat) => format !== "a4";

/**
 * Issue a document from a sale. `number` is passed in rather than generated here
 * because the visible sale reference (the POS receipt number) and the document
 * number should be the same string on the paper and in the sales list.
 */
export function issueDocument(input: {
  kind: PrintDocument["kind"];
  number: string;
  sourceId?: string;
  branchName: string;
  partyName: string;
  lines: PrintDocumentLine[];
  subtotal: number;
  discount?: number;
  taxLabel: string;
  taxRate: number;
  tax: number;
  /** Prices already carried the tax, so the paper prints it as included. */
  taxInclusive?: boolean;
  /** Cash rounding applied to the total, kept so the printed lines add up. */
  rounding?: number;
  total: number;
  paid?: number;
  change?: number;
  method: string;
  cashierName: string;
  /** The counter issuing it; its paper, footer and lines are copied onto the document. */
  terminalId?: string;
  format?: PrintFormat;
}): PrintDocument {
  const org = company();
  // Whichever till issued the sale — or the first enabled one, for a document that
  // did not come from a counter at all.
  const terminal = input.terminalId
    ? terminalById(input.terminalId)
    : defaultTerminal();
  const format = input.format ?? terminal.format;
  const row: PrintDocument = {
    id: `doc-${Date.now()}-${documentsStore.get().length}`,
    kind: input.kind,
    number: input.number,
    sourceId: input.sourceId,
    businessName: org.name,
    businessAddress: org.address,
    businessPhone: org.phone,
    businessTin: org.tin,
    businessVat: org.vatNumber,
    branchName: input.branchName,
    partyName: input.partyName,
    at: new Date().toISOString(),
    lines: input.lines,
    subtotal: input.subtotal,
    discount: input.discount ?? 0,
    taxLabel: input.taxLabel,
    taxRate: input.taxRate,
    tax: input.tax,
    taxInclusive: input.taxInclusive ?? false,
    rounding: input.rounding ?? 0,
    total: input.total,
    paid: input.paid ?? input.total,
    change: input.change ?? 0,
    method: input.method,
    cashierName: input.cashierName,
    terminalId: terminal.id,
    terminalName: terminal.name,
    // The switches are copied rather than read at print time, for the same reason
    // the prices are: a kiosk receipt must not gain or lose lines tomorrow.
    printFlags: printFlagsOf(terminal),
    // The footer is copied, not resolved at print time, for the same reason the
    // prices are: a policy change must not rewrite an issued document.
    footer: isThermal(format) ? terminal.footer : org.bankDetails,
    headerText: isThermal(format) ? terminal.header : "",
    returnPolicyText: isThermal(format) ? terminal.returnPolicy : "",
    format,
    printCount: 0,
  };
  documentsStore.add(row);
  return row;
}

/**
 * Cash rounding lives with the till, not the printer: the counter decides what
 * the customer owes. Re-exported here so the print surface keeps one import.
 */
export { roundToIncrement } from "@/lib/data/pos";

/** Mark a print, so a reprint can be labelled and counted. */
export function markPrinted(id: string) {
  const row = documentsStore.get().find((d) => d.id === id);
  if (!row) return;
  documentsStore.update(id, {
    printCount: row.printCount + 1,
    printedAt: new Date().toISOString(),
  } satisfies Partial<PrintDocument>);
}

/** Route a document is printed on. Kept here so nothing hand-assembles the path. */
export const printPath = (id: string) => `/print/${id}`;
