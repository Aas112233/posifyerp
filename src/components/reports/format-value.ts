import type { ValueFormat } from "@/lib/reports/types";
import { formatCompact, formatMoneyString, formatNumber, formatQuantityString } from "@/lib/utils";

// Value formatting shared by the report table, summary tiles and chart.
//
// THE INPUT IS THE LEDGER'S OWN TEXT
//   A report figure arrives as the decimal string Postgres summed, and it is formatted out of
//   that string. Parsing a `numeric(14,2)` total into a JS number to add it up is the step this
//   project refuses on every money screen (`lib/api/client.ts`, `lib/utils.ts`
//   `formatMoneyString`); parsing one to *compare* two figures for a sort, or to size a bar, is
//   arithmetic-free rendering and is done by the callers.
//
// BLANK IS NOT ZERO
//   The engine returns "" for a measure it cannot answer — a margin over no sales, a share of a
//   zero total — and it renders as an em dash. A 0.0% in a percentage column is a claim about
//   the shop; a dash is the engine declining to make one.

export function formatValue(value: string, format: ValueFormat, decimals = 2): string {
  const raw = (value ?? "").trim();
  if (raw === "") return "—";
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return "—";

  switch (format) {
    case "currency":
      // Six figures and up read better compacted; below that the cents come off the string.
      return Math.abs(numeric) >= 100_000 ? formatCompact(numeric) : formatMoneyString(raw);
    case "percent":
      return `${numeric.toFixed(decimals)}%`;
    case "number":
      return formatNumber(Math.round(numeric));
    case "quantity":
      return formatQuantityString(raw);
    case "decimal":
      return numeric.toFixed(decimals);
    default:
      return raw;
  }
}

/**
 * The same rule applied to a number, for the parts of a chart that only ever get a number.
 *
 * Recharts hands a tooltip the value it parsed to place the bar; by then the ledger's text is
 * gone, so the digits are rebuilt at the measure's own precision and handed back to
 * `formatValue`. That keeps the words in the tooltip identical to the column under the chart —
 * a currency series never shows a bare number — without pretending a chart is a sum. No figure
 * the operator reads as an amount passes through here: the table, the tiles and the CSV all
 * format the string.
 */
export function formatChartValue(value: number, format: ValueFormat, decimals = 2): string {
  if (!Number.isFinite(value)) return "—";
  const places =
    format === "currency" ? 2 : format === "quantity" ? 3 : format === "number" ? 0 : decimals;
  return formatValue(value.toFixed(places), format, decimals);
}

/** Short axis form: $12.4K rather than $12,430.55. Axis geometry, so a parsed number is fine. */
export function formatAxisValue(value: number, format: ValueFormat): string {
  if (format === "currency") return formatCompact(value);
  if (format === "percent") return `${Math.round(value)}%`;
  return formatNumber(Math.round(value));
}

/**
 * The same figure as a number, for sorting and bar widths only.
 *
 * Exported rather than inlined at each call site so the empty case has one answer — `null`, meaning
 * "nothing to compare" — instead of a silent 0 that sorts a no-data row in among the small ones.
 */
export function valueAsNumber(value: string | undefined): number | null {
  if (value === undefined || value.trim() === "") return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}
