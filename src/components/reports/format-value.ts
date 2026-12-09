import type { ValueFormat } from "@/lib/reports/types";
import { formatCompact, formatNumber } from "@/lib/utils";

// Value formatting shared by the report table, summary tiles and chart.

const currency = (value: number, decimals: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);

export function formatValue(value: number, format: ValueFormat, decimals = 2): string {
  if (!Number.isFinite(value)) return "—";

  switch (format) {
    case "currency":
      // Six figures and up read better compacted; below that keep the cents.
      return Math.abs(value) >= 100_000 ? formatCompact(value) : currency(value, decimals);
    case "percent":
      return `${value.toFixed(decimals)}%`;
    case "number":
      return formatNumber(Math.round(value));
    case "quantity":
      return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
    case "decimal":
      return value.toFixed(decimals);
    default:
      return String(value);
  }
}

/** Short axis form: $12.4K rather than $12,430.55. */
export function formatAxisValue(value: number, format: ValueFormat): string {
  if (format === "currency") return formatCompact(value);
  if (format === "percent") return `${Math.round(value)}%`;
  return formatNumber(Math.round(value));
}
