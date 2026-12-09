import { periodPresets } from "./catalog";
import { getWarehouse } from "./warehouse";
import type { ReportDefinition } from "./types";

// Request parsing for /api/reports/[report]. Kept separate so the screens and
// the HTTP layer share one definition of what a valid report query is.

export type ResolvedQuery = {
  query: {
    from: string;
    to: string;
    group: string;
    branch: string;
    staff: string;
    register: string;
    category: string;
    method: string;
    status: string;
  };
  format: "json" | "csv";
  error?: string;
};



const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** Format *and* calendar validity — `2026-13-45` must not slip through. */
function isRealDate(value: string) {
  if (!ISO_DATE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

const shift = (iso: string, days: number) =>
  new Date(Date.parse(`${iso}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** Latest day the dataset is guaranteed to contain. */
export function dataEnd() {
  return getWarehouse().to;
}

export function dataStart() {
  return getWarehouse().from;
}

/** Resolves a preset to an explicit from/to window inside the data range. */
export function resolvePreset(preset: string): { from: string; to: string } | undefined {
  const to = dataEnd();
  const first = dataStart();

  if (preset === "all") return { from: first, to };
  if (preset === "mtd") {
    const monthStart = `${to.slice(0, 7)}-01`;
    return { from: monthStart < first ? first : monthStart, to };
  }

  const found = periodPresets.find((item) => item.key === preset);
  if (!found || !found.days) return undefined;

  // "Today" is the anchor day itself, so a single day window is honest.
  const from = shift(to, -(found.days - 1));
  return { from: from < first ? first : from, to };
}

function clean(value: string | null, max = 80) {
  if (!value) return "";
  return value.trim().slice(0, max).replaceAll(/[<>"']/g, "");
}

export function parseReportRequest(url: URL, report: ReportDefinition): ResolvedQuery {
  const params = url.searchParams;
  const warehouse = getWarehouse();

  const preset = clean(params.get("preset"), 12);
  const fromPreset = preset ? resolvePreset(preset) : undefined;

  let from = clean(params.get("from"), 10) || fromPreset?.from || shift(warehouse.to, -29);
  let to = clean(params.get("to"), 10) || fromPreset?.to || warehouse.to;

  if (!isRealDate(from) || !isRealDate(to)) {
    return {
      format: params.get("format") === "csv" ? "csv" : "json",
      query: { from: "", to: "", group: report.dimensions[0].key, branch: "", staff: "", register: "", category: "", method: "", status: "" },
      error: "from and to must be ISO dates (YYYY-MM-DD)",
    };
  }

  if (from > to) [from, to] = [to, from];
  if (to > warehouse.to) to = warehouse.to;
  if (from < warehouse.from) from = warehouse.from;

  const requestedGroup = clean(params.get("group"), 24);
  const group = report.dimensions.some((dimension) => dimension.key === requestedGroup)
    ? requestedGroup
    : report.dimensions[0].key;

  const branch = clean(params.get("branch"), 24);

  return {
    query: {
      from: report.dateField ? from : "",
      to: report.dateField ? to : "",
      group,
      branch: branch && branch !== "all" ? branch : "",
      staff: clean(params.get("staff"), 60),
      register: clean(params.get("register"), 60),
      category: clean(params.get("category"), 60),
      method: clean(params.get("method"), 60),
      status: clean(params.get("status"), 60),
    },
    format: params.get("format") === "csv" ? "csv" : "json",
  };
}
