"use client";

// App-wide preferences. One settings row, edited on Settings → General.
// The money formatters in lib/utils read the currency from here at call time,
// so a single change re-labels every amount in the app.

import { createCollection } from "@/lib/data/store";
import { setActiveCurrency } from "@/lib/utils";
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

export const appSettingsStore = createCollection<AppSettings>([{ id: "app-settings", currency: "USD" }]);

/** The one settings row. */
export function appSettings(): AppSettings {
  return appSettingsStore.get()[0];
}

export function setCurrency(code: string) {
  // The formatters read the plain module variable, so it moves with the store.
  setActiveCurrency(code);
  appSettingsStore.update("app-settings", { currency: code });
}
