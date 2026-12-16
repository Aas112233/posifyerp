export { cn } from "cn";

/**
 * The currency every money formatter uses unless a call passes one explicitly.
 * A plain module variable, not a store: this file is imported by server
 * components too, and the formatters must stay callable from anywhere.
 * Settings → General updates it through app-settings.setCurrency, and the app
 * layout re-keys its content on change so every amount re-renders.
 */
let activeCurrency = "USD";

export function getActiveCurrency() {
  return activeCurrency;
}

export function setActiveCurrency(code: string) {
  activeCurrency = code;
}

/**
 * Master decimal places, same module-variable pattern as the currency: the
 * app settings row owns them, Settings → General pushes them here through
 * app-settings setters, and every formatter/rounding call reads them at call
 * time. Defaults match what the app did before the setting existed — money 2,
 * quantity 3 — so no stored figure changes meaning on first load.
 */
let moneyDecimals = 2;
let quantityDecimals = 3;

export function getMoneyDecimals() {
  return moneyDecimals;
}

export function getQuantityDecimals() {
  return quantityDecimals;
}

export function setActiveDecimals(next: { money?: number; quantity?: number }) {
  if (next.money !== undefined) moneyDecimals = next.money;
  if (next.quantity !== undefined) quantityDecimals = next.quantity;
}

const pow10 = (digits: number) => Math.pow(10, digits);

/** Round at the money boundary the master declares. Never for accumulation. */
export function roundMoney(value: number) {
  const p = pow10(moneyDecimals);
  return Math.round((value + Number.EPSILON) * p) / p;
}

/** Round at the quantity boundary the master declares. */
export function roundQty(value: number) {
  const p = pow10(quantityDecimals);
  return Math.round((value + Number.EPSILON) * p) / p;
}

/**
 * The symbol of the active currency — "$", "£", "R$". For the tight places where a
 * currency code would not fit: the unit shown inside a money input. Falls back to
 * the code itself when the locale has no symbol for it, which is still clearer than
 * an empty box. Read at call time, like every other formatter here, so a change on
 * Settings → General reaches it without a reload.
 */
export function currencySymbol(currency = getActiveCurrency()): string {
  try {
    const parts = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).formatToParts(0);
    return parts.find((part) => part.type === "currency")?.value?.trim() || currency;
  } catch {
    // A code this machine does not know. Better a bare "ETB" than a form that
    // will not render at all.
    return currency;
  }
}

export function formatCurrency(amount: number, currency = getActiveCurrency()) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: moneyDecimals,
    maximumFractionDigits: moneyDecimals,
  }).format(amount);
}

/**
 * Money that arrived as a decimal STRING, formatted without a float step.
 *
 * `formatCurrency` takes a number and is right for figures already held as one. A
 * `numeric(14,2)` value from the API is not: `Number("36.10")` is how an exact
 * database figure becomes a rounding argument at the counter, so the digits are
 * grouped from the string itself and the symbol comes from the active currency.
 */
export function formatMoneyString(value: string, currency = getActiveCurrency()) {
  const negative = value.trimStart().startsWith("-");
  const unsigned = negative ? value.trimStart().slice(1) : value.trimStart();
  const [whole, fraction = ""] = unsigned.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${currencySymbol(currency)} ${grouped}${fraction ? `.${fraction}` : ""}`;
}

/** A bare quantity, shown with the master's quantity decimals. */
export function formatQuantity(value: number) {
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: quantityDecimals,
  }).format(value);
}

/**
 * A quantity that arrived as a decimal STRING (`numeric(14,3)`).
 *
 * Trailing zeros are trimmed from the string rather than by parsing: `"96.000"` is what the
 * driver returns for a whole shelf count and `"2.500"` is half a pack, so the digits decide
 * how it reads. `Number("0.0000001")`-style drift cannot appear here because nothing is
 * converted — the sign, the grouping and the decimals are all string operations.
 */
export function formatQuantityString(value: string) {
  const trimmed = value.trim();
  const negative = trimmed.startsWith("-");
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [whole = "0", fraction = ""] = unsigned.split(".");
  const kept = fraction.slice(0, quantityDecimals).replace(/0+$/, "");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${grouped}${kept ? `.${kept}` : ""}`;
}

export function formatCompact(amount: number, currency = getActiveCurrency()) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(amount);
}

export function formatCurrencyCompact(amount: number, currency = getActiveCurrency(), digits = 0) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    maximumFractionDigits: digits,
  }).format(amount);
}

export function formatNumber(value: number) {
  return new Intl.NumberFormat("en-US").format(value);
}

export function formatPercent(value: number) {
  return `${value > 0 ? "+" : ""}${value.toFixed(1)}%`;
}

/** Percentage change between two values, guarding against a zero baseline. */
export function percentChange(current: number, previous: number) {
  if (!previous) return current === 0 ? 0 : 100;
  return ((current - previous) / Math.abs(previous)) * 100;
}

/** Clamp a number into an inclusive range. */
export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/** Sum helper used across dashboard aggregations. */
export function sum(values: number[]) {
  return values.reduce((total, value) => total + value, 0);
}

/** Two-letter initials for avatar fallbacks. */
export function initials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

/** "2026-12-08" -> "Mon, Dec 8" without timezone drift. */
export function formatDayLabel(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** Compact relative time for activity feeds ("12m ago", "3h ago"). */
export function relativeTime(value: string | Date, now = new Date()) {
  const date = typeof value === "string" ? new Date(value) : value;
  const diff = Math.max(0, now.getTime() - date.getTime());
  const minutes = Math.round(diff / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}
