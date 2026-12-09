import {
  attendance,
  branches,
  customers,
  products,
  purchaseOrders,
  registers,
  stockItems,
  stockMovements,
  supplierBills,
} from "@/lib/data/mock";
import { findReport } from "./catalog";
import { getWarehouse } from "./warehouse";
import type {
  FilterKey,
  Measure,
  ReportColumn,
  ReportDefinition,
  ReportFilterOptions,
  ReportResult,
  ReportRow,
  ReportSummaryTile,
  SourceKey,
} from "./types";

// ---------------------------------------------------------------------------
// Report engine
//
// One grouping pipeline serves every report:
//   source rows → pre-filter → period + dimension filters → group → base
//   measures → derived measures → sort → totals → summary tiles (against the
//   previous period) → chart series.
//
// Reports never touch the fixtures themselves, which is what keeps the
// catalogue declarative and lets a SQL backend feed the same screens later.
// ---------------------------------------------------------------------------

type Row = Record<string, string | number | boolean>;
type RowFilter = (row: Row) => boolean;

export type ReportQueryValues = {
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

const EMPTY_QUERY: ReportQueryValues = {
  from: "",
  to: "",
  group: "",
  branch: "",
  staff: "",
  register: "",
  category: "",
  method: "",
  status: "",
};

const WEEKDAY_LABELS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const BRANCH_NAME = new Map(branches.map((branch) => [branch.id, branch.name]));
const DAY_MS = 86_400_000;

const round = (value: number, decimals: number) => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

const dayNumber = (iso: string) => Date.parse(`${iso}T00:00:00.000Z`) / DAY_MS;
const shiftDate = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);

type BaseMeasure = Extract<
  Measure,
  { kind: "sum" | "count" | "countDistinct" | "avg" | "min" | "max" }
>;

// --------------------------------- sources ---------------------------------

function stockLevelRows(): Row[] {
  const productIndex = new Map(products.map((product) => [product.id, product]));

  return stockItems.map((item) => {
    const product = productIndex.get(item.productId);
    const unitCost = product?.cost ?? 0;
    const unitPrice = product?.price ?? 0;
    // Order up to two reorder points, net of what is already on the way.
    const suggested = Math.max(0, Math.ceil(item.reorderPoint * 2 - item.onHand - item.incoming));

    return {
      id: item.id,
      productName: item.productName,
      sku: item.sku,
      branchId: item.branchId,
      branchName: item.branchName,
      status: item.status,
      onHand: item.onHand,
      reserved: item.reserved,
      incoming: item.incoming,
      reorderPoint: item.reorderPoint,
      unitCost,
      unitPrice,
      costValue: round(item.onHand * unitCost, 2),
      retailValue: round(item.onHand * unitPrice, 2),
      toOrder: suggested,
      orderCost: round(suggested * unitCost, 2),
    };
  });
}

function supplierBillRows(): Row[] {
  const asAt = dayNumber(getWarehouse().anchor);

  return supplierBills.map((bill) => {
    const outstanding = round(bill.total - bill.paid, 2);
    const daysLate = Math.round(asAt - dayNumber(bill.dueAt));
    const bucket =
      outstanding <= 0
        ? "Settled"
        : daysLate <= 0
          ? "Not due yet"
          : daysLate <= 30
            ? "1-30 days late"
            : daysLate <= 60
              ? "31-60 days late"
              : "Over 60 days late";

    return {
      id: bill.id,
      billNo: bill.billNo,
      supplierName: bill.supplierName,
      issuedAt: bill.at,
      dueAt: bill.dueAt,
      month: bill.at.slice(0, 7),
      daysLate: Math.max(0, daysLate),
      total: bill.total,
      paid: bill.paid,
      outstanding,
      status: bill.status,
      bucket,
    };
  });
}

function customerRows(): Row[] {
  return customers.map((customer) => {
    const usage = customer.creditLimit > 0 ? customer.due / customer.creditLimit : 0;
    const bucket =
      customer.due <= 0 ? "Clear" : usage >= 1 ? "Over limit" : usage >= 0.7 ? "Near limit" : "Within limit";

    return {
      id: customer.id,
      name: customer.name,
      groupName: customer.groupName,
      phone: customer.phone,
      due: customer.due,
      creditLimit: customer.creditLimit,
      totalSpent: customer.totalSpent,
      visits: customer.visits,
      loyaltyPoints: customer.loyaltyPoints,
      bucket,
    };
  });
}

/**
 * Statement rows. Revenue and cost of sales are aggregated from the sale-line
 * facts first, so the P&L report never has to scan 100k lines per request.
 */
function profitLossRows(): Row[] {
  const warehouse = getWarehouse();
  const revenue = new Map<string, { net: number; cost: number }>();

  for (const line of warehouse.sales) {
    const bucket = revenue.get(line.month) ?? { net: 0, cost: 0 };
    bucket.net += line.net;
    bucket.cost += line.cost;
    revenue.set(line.month, bucket);
  }

  const rows: Row[] = [];

  for (const [month, totals] of [...revenue].sort((a, b) => a[0].localeCompare(b[0]))) {
    // Costs are stored negative, so summing `amount` yields net profit without
    // a derived statement row that would double-count when totalled.
    rows.push(
      { id: `pl-rev-${month}`, month, item: "Revenue", category: "Net sales", amount: round(totals.net, 2) },
      {
        id: `pl-cogs-${month}`,
        month,
        item: "Cost of sales",
        category: "Direct costs",
        amount: round(-totals.cost, 2),
      }
    );
  }

  const expenses = new Map<string, number>();
  for (const expense of warehouse.expenses) {
    const key = `${expense.month}::${expense.categoryName}`;
    expenses.set(key, round((expenses.get(key) ?? 0) + expense.amount, 2));
  }

  for (const [key, amount] of [...expenses].sort((a, b) => a[0].localeCompare(b[0]))) {
    const [month, category] = key.split("::");
    rows.push({
      id: `pl-opex-${key}`,
      month,
      item: "Operating expense",
      category,
      amount: -amount,
    });
  }

  return rows;
}

function adaptedRows(source: SourceKey): { rows: Row[]; note?: string } {
  const warehouse = getWarehouse();

  switch (source) {
    case "saleLines":
      return { rows: warehouse.sales, note: "Net excludes VAT; each row is one sale line." };
    case "expenses":
      return { rows: warehouse.expenses };
    case "profitLoss":
      return {
        rows: profitLossRows(),
        note: "Costs are stored negative, so the total row is net profit.",
      };
    case "stockLevels":
      return { rows: stockLevelRows(), note: "Stock on hand as at the latest data date — not period filtered." };
    case "stockMovements":
      return {
        rows: stockMovements.map((movement) => ({
          id: movement.id,
          date: movement.at.slice(0, 10),
          month: movement.at.slice(0, 7),
          type: movement.type,
          productName: movement.productName,
          sku: movement.sku,
          branchName: movement.branchName,
          staffName: movement.staffName,
          reference: movement.reference,
          quantity: movement.quantity,
          quantityIn: movement.quantity > 0 ? movement.quantity : 0,
          quantityOut: movement.quantity < 0 ? -movement.quantity : 0,
        })),
        note: "The stock fixture keeps the last 24 movements, which is why a long period looks thin here.",
      };
    case "purchaseOrders":
      return {
        rows: purchaseOrders.map((order) => ({
          id: order.id,
          date: order.at.slice(0, 10),
          month: order.at.slice(0, 7),
          orderNo: order.orderNo,
          supplierName: order.supplierName,
          branchName: order.branchName,
          lines: order.lines,
          total: order.total,
          status: order.status,
        })),
        note: "The purchase fixture keeps the last 12 orders.",
      };
    case "supplierBills":
      return { rows: supplierBillRows(), note: `Balances as at ${warehouse.anchor}, aged against each due date.` };
    case "customers":
      return { rows: customerRows(), note: "Outstanding balances as at the latest data date." };
    case "registers":
      return {
        rows: registers.map((register) => ({
          id: register.id,
          name: register.name,
          registerLabel: `${register.name} – ${register.branchName}`,
          branchId: register.branchId,
          branchName: register.branchName,
          status: register.status,
          openedBy: register.openedBy,
          openedAt: register.openedAt,
          float: register.float,
          cashSales: register.cashSales,
          expectedCash: register.expectedCash,
        })),
        note: "Live drawer state for currently open sessions.",
      };
    case "attendance":
      return {
        rows: attendance.map((entry) => ({
          id: entry.id,
          date: entry.date,
          month: entry.date.slice(0, 7),
          staffName: entry.staffName,
          status: entry.status,
          workedHours: entry.workedHours,
        })),
        note: "The attendance fixture holds today's shift only.",
      };
  }
}

const sourceCache = new Map<SourceKey, { rows: Row[]; note?: string }>();

function getSource(source: SourceKey) {
  const cached = sourceCache.get(source);
  if (cached) return cached;
  const built = adaptedRows(source);
  sourceCache.set(source, built);
  return built;
}

// -------------------------------- filtering --------------------------------

function preFilterPredicate(report: ReportDefinition): RowFilter[] {
  return (report.preFilter ?? []).map((filter) => {
    if (filter.in) {
      const allowed = new Set<string | number>(filter.in);
      return (row: Row) => allowed.has(row[filter.field] as string | number);
    }
    if (filter.greaterThan !== undefined) {
      const limit = filter.greaterThan;
      return (row: Row) => Number(row[filter.field] ?? 0) > limit;
    }
    const expected = filter.equals;
    return (row: Row) => row[filter.field] === expected;
  });
}

function valueFilter(field: string, value: string): RowFilter {
  return (row) => String(row[field] ?? "") === value;
}

function branchFilter(value: string): RowFilter {
  const name = BRANCH_NAME.get(value);
  return (row) => row.branchId === value || (!!name && row.branchName === name);
}

function buildFilters(report: ReportDefinition, query: ReportQueryValues): RowFilter[] {
  const filters = preFilterPredicate(report);

  if (query.branch) filters.push(branchFilter(query.branch));
  if (query.staff) filters.push(valueFilter("staffName", query.staff));
  if (query.register) filters.push(valueFilter("registerName", query.register));
  if (query.category) filters.push(valueFilter("categoryName", query.category));
  if (query.method) filters.push(valueFilter("method", query.method));
  if (query.status) filters.push(valueFilter("status", query.status));

  if (report.dateField && query.from && query.to) {
    const field = report.dateField;
    const { from, to } = query;

    if (field === "month") {
      // Monthly statement rows are kept when their month overlaps the window.
      const fromMonth = from.slice(0, 7);
      const toMonth = to.slice(0, 7);
      filters.push((row) => {
        const value = String(row.month ?? "");
        return value >= fromMonth && value <= toMonth;
      });
    } else {
      filters.push((row) => {
        const value = String(row[field] ?? "");
        return value >= from && value <= to;
      });
    }
  }

  return filters;
}

function applyFilters(rows: Row[], filters: RowFilter[]) {
  if (!filters.length) return rows;
  return rows.filter((row) => filters.every((filter) => filter(row)));
}

// -------------------------------- grouping ---------------------------------

function resolve(row: Row, field: string): string | number {
  // VAT rating is derived from the line rate instead of being stored twice.
  if (field === "rating") {
    const rate = Number(row.taxRate ?? 0);
    return rate > 0 ? `Standard ${Math.round(rate * 100)}%` : "Zero-rated";
  }
  const value = row[field];
  if (typeof value === "number") return value;
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return "Unknown";
}

function dimensionLabel(report: ReportDefinition, field: string, raw: string | number): string {
  if (field === "hour") return `${String(raw).padStart(2, "0")}:00`;
  if (field === "weekday") return WEEKDAY_LABELS[Number(raw)] ?? String(raw);
  if (typeof raw === "number") return String(raw);
  return raw === "" ? "Unknown" : raw;
}

function computeValues(measures: Measure[], rows: Row[]): Record<string, number> {
  const values: Record<string, number> = {};

  const passes: ((measure: Measure) => boolean)[] = [
    (measure) => measure.kind === "sum" || measure.kind === "count" || measure.kind === "countDistinct" || measure.kind === "avg" || measure.kind === "min" || measure.kind === "max",
    (measure) => measure.kind === "difference",
    (measure) => measure.kind === "ratio",
  ];

  for (const pass of passes) {
    for (const measure of measures) {
      if (!pass(measure)) continue;

      if (measure.kind === "difference") {
        values[measure.key] = (values[measure.numerator] ?? 0) - (values[measure.denominator] ?? 0);
        continue;
      }
      if (measure.kind === "ratio") {
        const denominator = values[measure.denominator] ?? 0;
        values[measure.key] = denominator === 0 ? 0 : ((values[measure.numerator] ?? 0) / denominator) * (measure.scale ?? 1);
        continue;
      }

      const base = measure as BaseMeasure;
      const selected = base.when ? rows.filter((row) => row[base.when!.field] === base.when!.equals) : rows;
      const field = base.field;
      const numeric = (row: Row) => Number(row[field ?? ""] ?? 0);

      switch (base.kind) {
        case "count":
          values[base.key] = selected.length;
          break;
        case "countDistinct":
          values[base.key] = new Set(selected.map((row) => row[field ?? "id"])).size;
          break;
        case "sum":
          values[base.key] = selected.reduce((sum, row) => sum + numeric(row), 0);
          break;
        case "avg":
          values[base.key] = selected.length ? selected.reduce((sum, row) => sum + numeric(row), 0) / selected.length : 0;
          break;
        case "min":
          values[base.key] = selected.length ? Math.min(...selected.map(numeric)) : 0;
          break;
        case "max":
          values[base.key] = selected.length ? Math.max(...selected.map(numeric)) : 0;
          break;
      }
    }
  }

  return values;
}

function columnsFor(report: ReportDefinition, dimensionKey: string): ReportColumn[] {
  const dimension = report.dimensions.find((item) => item.key === dimensionKey) ?? report.dimensions[0];
  const columns: ReportColumn[] = [
    {
      key: "__dimension",
      label: dimension.label,
      format: dimension.format ?? "text",
      align: "left",
      isDimension: true,
    },
  ];

  for (const measure of report.measures) {
    columns.push({
      key: measure.key,
      label: measure.label,
      format: measure.format,
      align: "right",
      decimals: measure.decimals ?? (measure.format === "percent" ? 1 : 2),
      isDimension: false,
    });
  }

  return columns;
}

function sortRows(report: ReportDefinition, rows: ReportRow[]): ReportRow[] {
  const sort = report.sort;
  if (!sort) return rows;
  const dir = sort.dir === "asc" ? 1 : -1;

  return [...rows].sort((a, b) => {
    if (sort.key === "__dimension") {
      const numericA = Number(a.id);
      const numericB = Number(b.id);
      if (!Number.isNaN(numericA) && !Number.isNaN(numericB)) return (numericA - numericB) * dir;
      return a.id.localeCompare(b.id) * dir;
    }
    return ((a.values[sort.key] ?? 0) - (b.values[sort.key] ?? 0)) * dir;
  });
}

function summaryTiles(
  report: ReportDefinition,
  totals: Record<string, number>,
  previousTotals: Record<string, number> | null
): ReportSummaryTile[] {
  const byKey = new Map<string, Measure>(report.measures.map((measure) => [measure.key, measure]));

  return report.headline.map((key) => {
    const measure = byKey.get(key);
    const format = (measure?.format as ReportSummaryTile["format"]) ?? "number";
    const decimals = measure?.decimals ?? (format === "percent" ? 1 : 2);
    const value = round(totals[key] ?? 0, decimals);
    const previous = previousTotals ? round(previousTotals[key] ?? 0, decimals) : null;

    let delta: number | null = null;
    if (previous !== null) {
      delta =
        format === "percent"
          ? round(value - previous, 1)
          : previous === 0
            ? null
            : round(((value - previous) / Math.abs(previous)) * 100, 1);
    }

    return { key, label: measure?.label ?? key, format, value, previous, delta, decimals };
  });
}

function buildChart(report: ReportDefinition, rows: ReportRow[], isTimeSeries: boolean) {
  const spec = report.chart;
  if (!spec) return null;

  const primary = spec.series[0].measure;
  const limit = spec.limit ?? (isTimeSeries ? 180 : spec.type === "pie" ? 8 : 12);
  const ordered = isTimeSeries || spec.type === "pie" ? rows : [...rows].sort((a, b) => (b.values[primary] ?? 0) - (a.values[primary] ?? 0));
  const visible = ordered.slice(0, limit);

  const data: Record<string, string | number>[] = visible.map((row) => {
    const point: Record<string, string | number> = { label: row.dimension };
    for (const series of spec.series) point[series.measure] = round(row.values[series.measure] ?? 0, 2);
    return point;
  });

  if (spec.type === "pie" && ordered.length > visible.length) {
    const remainder = round(
      ordered.slice(visible.length).reduce((sum, row) => sum + (row.values[primary] ?? 0), 0),
      2
    );
    if (remainder !== 0) data.push({ label: "All other", [primary]: remainder });
  }

  return { ...spec, data };
}

export function runReport(reportId: string, query: Partial<ReportQueryValues> = {}): ReportResult {
  const report = findReport(reportId);
  if (!report) throw new Error(`Unknown report "${reportId}"`);

  const resolved: ReportQueryValues = { ...EMPTY_QUERY, ...query };
  const { rows: sourceRows, note } = getSource(report.source);

  const dimension =
    report.dimensions.find((item) => item.key === resolved.group) ?? report.dimensions[0];

  const current = applyFilters(sourceRows, buildFilters(report, resolved));

  // Comparison window: the immediately preceding period of the same length.
  let previousTotals: Record<string, number> | null = null;
  let comparisonPeriod: ReportResult["comparisonPeriod"] = null;

  if (report.dateField && resolved.from && resolved.to) {
    const days = Math.max(1, dayNumber(resolved.to) - dayNumber(resolved.from) + 1);
    const to = shiftDate(resolved.from, -1);
    const from = shiftDate(to, -(days - 1));
    const previous = applyFilters(sourceRows, buildFilters(report, { ...resolved, from, to }));
    previousTotals = computeValues(report.measures, previous);
    comparisonPeriod = { from, to, days, label: "previous period" };
  }

  const grouped: ReportRow[] = [];
  const buckets = new Map<string, Row[]>();

  for (const row of current) {
    const key = String(resolve(row, dimension.field));
    const bucket = buckets.get(key);
    if (bucket) bucket.push(row);
    else buckets.set(key, [row]);
  }

  for (const [key, rows] of buckets) {
    grouped.push({
      id: key,
      dimension: dimensionLabel(report, dimension.field, resolve(rows[0], dimension.field)),
      values: computeValues(report.measures, rows),
    });
  }

  const rows = sortRows(report, grouped);
  const totals = computeValues(report.measures, current);

  // Share-of-total is relative to the whole result, so it comes last.
  for (const measure of report.measures) {
    if (measure.kind !== "share") continue;
    const base = totals[measure.of] ?? 0;
    const decimals = measure.decimals ?? 1;
    for (const row of rows) {
      row.values[measure.key] = base === 0 ? 0 : round(((row.values[measure.of] ?? 0) / base) * 100, decimals);
    }
    totals[measure.key] = base === 0 ? 0 : 100;
  }

  const isTimeSeries = ["day", "week", "month"].includes(dimension.key);

  return {
    meta: {
      id: report.id,
      title: report.title,
      purpose: report.purpose,
      group: report.group,
      generatedAt: new Date().toISOString(),
      sourceRows: current.length,
      note,
    },
    period: {
      from: resolved.from,
      to: resolved.to,
      days: resolved.from && resolved.to ? Math.max(1, dayNumber(resolved.to) - dayNumber(resolved.from) + 1) : 0,
      label: report.dateField ? `${resolved.from} → ${resolved.to}` : `Position as at ${getWarehouse().anchor}`,
    },
    comparisonPeriod,
    appliedFilters: {
      branch: resolved.branch ? (BRANCH_NAME.get(resolved.branch) ?? resolved.branch) : undefined,
      staff: resolved.staff || undefined,
      category: resolved.category || undefined,
      method: resolved.method || undefined,
      status: resolved.status || undefined,
    },
    dimension: {
      key: dimension.key,
      label: dimension.label,
      options: report.dimensions.map((item) => ({ value: item.key, label: item.label })),
    },
    filterOptions: collectFilterOptions(report, current),
    columns: columnsFor(report, dimension.key),
    rows,
    totals,
    summary: summaryTiles(report, totals, previousTotals),
    chart: buildChart(report, rows, isTimeSeries),
  };
}

/** Option lists for the filter bar, derived from the report's own source. */
function collectFilterOptions(report: ReportDefinition, rows: Row[]): ReportFilterOptions {
  const wanted = new Set(report.filters ?? []);

  const distinct = (key: FilterKey, field: string) =>
    wanted.has(key)
      ? [...new Set(rows.map((row) => row[field]).filter((value) => value !== undefined && value !== ""))]
          .map(String)
          .sort((a, b) => a.localeCompare(b))
      : [];

  return {
    branch: wanted.has("branch") ? branches.map((branch) => ({ value: branch.id, label: branch.name })) : [],
    staff: distinct("staff", "staffName"),
    register: distinct("register", "registerName"),
    category: distinct("category", "categoryName"),
    method: distinct("method", "method"),
    status: distinct("status", "status"),
  };
}

export function filterOptions(reportId: string): ReportFilterOptions | undefined {
  const report = findReport(reportId);
  if (!report) return undefined;
  return collectFilterOptions(report, getSource(report.source).rows);
}
