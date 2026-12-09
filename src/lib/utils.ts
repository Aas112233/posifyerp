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

export function formatCurrency(amount: number, currency = getActiveCurrency()) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(amount);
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
