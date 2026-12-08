import type { ReportColumn, ReportResult } from "./types";

// CSV export. Values are written raw (no currency glyph, no thousands
// separator) so Excel and Google Sheets parse them as numbers.

function escapeCell(value: string) {
  const needsQuotes = /[",\r\n]/.test(value);
  const escaped = value.replaceAll('"', '""');
  return needsQuotes ? `"${escaped}"` : escaped;
}

function cellFor(column: ReportColumn, value: string | number | undefined): string {
  if (value === undefined || value === null || value === "") return "";
  if (column.isDimension) return escapeCell(String(value));
  const numeric = Number(value);
  if (Number.isNaN(numeric)) return escapeCell(String(value));
  return numeric.toFixed(column.decimals ?? 2);
}

export function reportToCsv(result: ReportResult): string {
  const header = result.columns.map((column) => escapeCell(column.label));
  const lines = [header.join(",")];

  for (const row of result.rows) {
    lines.push(
      result.columns
        .map((column) => cellFor(column, column.isDimension ? row.dimension : row.values[column.key]))
        .join(",")
    );
  }

  if (result.rows.length > 1) {
    const totalsRow = result.columns.map((column) =>
      column.isDimension ? escapeCell("Total") : cellFor(column, result.totals[column.key])
    );
    lines.push(totalsRow.join(","));
  }

  // BOM keeps Excel happy with the en-dash used in some labels.
  return `\ufeff${lines.join("\r\n")}\r\n`;
}

export function csvFilename(result: ReportResult) {
  const period = result.period.from ? `_${result.period.from}_${result.period.to}` : "";
  return `${result.meta.id}${period}.csv`;
}
