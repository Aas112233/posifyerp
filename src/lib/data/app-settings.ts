"use client";

// App-wide preferences. One settings row, edited on Settings → General.
// The money formatters in lib/utils read the currency from here at call time,
// so a single change re-labels every amount in the app.

import { createCollection } from "@/lib/data/store";
import { setActiveCurrency, setActiveDecimals } from "@/lib/utils";
import type { AppSettings } from "@/types";

/** Common currencies the picker offers; Intl supplies the symbol and format. */
export const CURRENCY_OPTIONS = [
  { value: "USD", label: "US Dollar (USD)" },
  { value: "EUR", label: "Euro (EUR)" },
  { value: "GBP", label: "British Pound (GBP)" },
  { value: "SAR", label: "Saudi Riyal (SAR)" },
  { value: "AED", label: "UAE Dirham (AED)" },
  { value: "EGP", label: "Egyptian Pound (EGP)" },
  { value: "KES", label: "Kenyan Shilling (KES)" },
  { value: "TZS", label: "Tanzanian Shilling (TZS)" },
  { value: "TRY", label: "Turkish Lira (TRY)" },
  { value: "INR", label: "Indian Rupee (INR)" },
  { value: "CNY", label: "Chinese Yuan (CNY)" },
] as const;

export const appSettingsStore = createCollection<AppSettings>([
  { id: "app-settings", currency: "USD", moneyDecimals: 2, quantityDecimals: 3 },
]);

/** The one settings row. */
export function appSettings(): AppSettings {
  return appSettingsStore.get()[0];
}

export function setCurrency(code: string) {
  // The formatters read the plain module variable, so it moves with the store.
  setActiveCurrency(code);
  appSettingsStore.update("app-settings", { currency: code });
}

/**
 * The master decimal places. The store row is the record of what the shop
 * chose; the module mirror in lib/utils is what every formatter and the
 * rounding helpers read at call time, exactly like the currency.
 */
export function setMoneyDecimals(digits: number) {
  const d = Math.min(4, Math.max(0, Math.round(digits)));
  setActiveDecimals({ money: d });
  appSettingsStore.update("app-settings", { moneyDecimals: d });
}

export function setQuantityDecimals(digits: number) {
  const d = Math.min(3, Math.max(0, Math.round(digits)));
  setActiveDecimals({ quantity: d });
  appSettingsStore.update("app-settings", { quantityDecimals: d });
}
