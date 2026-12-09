// One source for every "how was this paid?" picker. A type says which side of the
// money it belongs to — customers paying you (`sale`) or you paying a supplier
// (`purchase`) — and pickers pass the side they are on, so a supplier payment
// never offers "Store credit" and a receipt never offers "Cheque".
//
// Everything stores the payment type's *name*, because that is what the existing
// rows (sale.method, receipts.method, supplierPayments.method) already hold.
//
// These reads are not reactive on their own — a component that must refresh the
// moment a type is created on the Payment types screen wraps the store in
// useCollection and filters the records itself. Form dialogs re-render whenever
// the screen behind them does, so calling these at render time is enough.

import { paymentTypesStore } from "@/lib/data/collections";
import type { PaymentTypeRow } from "@/types";

export type PaymentUsage = "sale" | "purchase";

export type PaymentTypeOption = {
  /** Stored on the record and shown in the picker. */
  value: string;
  label: string;
  code: string;
};

function toOption(row: PaymentTypeRow): PaymentTypeOption {
  return { value: row.name, label: row.name, code: row.code };
}

const allowedFor = (row: PaymentTypeRow, usage?: PaymentUsage) =>
  usage === undefined ? true : usage === "sale" ? row.atSale : row.atPurchase;

/** Active types usable for `usage`; pass atTill for the POS keypad. */
function usableRows(filter: { usage?: PaymentUsage; atTill?: boolean } = {}): PaymentTypeRow[] {
  return paymentTypesStore
    .get()
    .filter((row) => row.active && allowedFor(row, filter.usage) && (!filter.atTill || row.atTill));
}

export function paymentTypeItems(filter: { usage?: PaymentUsage; atTill?: boolean } = {}): PaymentTypeOption[] {
  return usableRows(filter).map(toOption);
}

/**
 * The type a picker preselects: that side's default, falling back to the first
 * usable one. Without `usage` the money-in default wins.
 */
export function defaultPaymentType(
  filter: { usage?: PaymentUsage; atTill?: boolean } = {},
): PaymentTypeOption | undefined {
  const rows = usableRows(filter);
  const chosen =
    rows.find((row) => (filter.usage === "purchase" ? row.defaultPurchase : row.defaultSale)) ?? rows[0];
  return chosen ? toOption(chosen) : undefined;
}
