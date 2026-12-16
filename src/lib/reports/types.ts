// Contract between the report engine (server) and the report screens (client).
// Everything here is serialisable JSON — the client can render any report
// without knowing anything about the data behind it.
//
// MONEY IS A STRING AND STAYS ONE
//   Every figure the engine returns is the `numeric` text Postgres produced: the summing
//   happened in the database, and the client groups the digits out of the string. A
//   `numeric(14,2)` total that passes through a JS number on its way to a screen is the step
//   this project refuses everywhere else (`lib/api/client.ts`, `lib/utils.ts`
//   `formatMoneyString`), and a report is the most legal-document thing on the screen. The
//   floats left in here are chart geometry and a headline tile's delta — ratios for display,
//   never amounts.
//
// MONEY IS A STRING AND STAYS ONE
//   Every figure the engine returns is the `numeric` text Postgres produced: the summing
//   happened in the database, and `formatValue` groups the digits out of the string. A
//   `numeric(14,2)` total that passes through a JS number on its way to a screen is the one
//   step this project refuses everywhere else (see `lib/api/client.ts`), and a report is the
//   most legal-document thing on the screen. The only floats here are chart geometry and the
//   delta on a headline tile, which is a ratio for display and never an amount.

export type ReportGroupKey = "sales" | "inventory" | "purchasing" | "finance" | "staff";

export type ReportGroups = { key: ReportGroupKey; label: string; description: string }[];

export type ValueFormat = "currency" | "number" | "quantity" | "percent" | "decimal" | "text" | "date";

export type SourceKey =
  | "saleLines"
  | "profitLoss"
  | "expenses"
  | "stockMovements"
  | "stockLevels"
  | "purchaseOrders"
  | "supplierBills"
  | "customers"
  | "registers"
  | "attendance";

export type FilterKey = "branch" | "staff" | "category" | "method" | "status" | "register";

export type Dimension = {
  key: string;
  label: string;
  /** Field on the source row. Date sources accept day | week | month. */
  field: string;
  format?: ValueFormat;
  hint?: string;
};

export type Measure =
  | {
      kind: "sum" | "count" | "countDistinct" | "avg" | "min" | "max";
      key: string;
      label: string;
      format: ValueFormat;
      field?: string;
      /** Restricts the measure to rows whose field equals this value. */
      when?: { field: string; equals: string | number | boolean };
      decimals?: number;
    }
  | {
      kind: "difference" | "ratio";
      key: string;
      label: string;
      format: ValueFormat;
      /** Both operands must be declared earlier in the measure list. */
      numerator: string;
      denominator: string;
      scale?: number;
      decimals?: number;
    }
  | {
      kind: "share";
      key: string;
      label: string;
      format: "percent";
      of: string;
      decimals?: number;
    };

export type ChartSpec = {
  type: "line" | "bar" | "composed" | "pie";
  label: string;
  series: { measure: string; label: string; color: string; axis?: "left" | "right" }[];
  /** Number of rows plotted; the rest stays in the table only. */
  limit?: number;
};

/**
 * A standing restriction on a report — the reorder list shows only `low` and `out`, the
 * receivables report only customers who owe — lives inside the report's own SQL, next to the
 * reason for it. It used to be a declarative field here, interpreted in the browser over the
 * demo array, which let the catalogue describe a restriction the read did not apply.
 */
export type ReportDefinition = {
  id: string;
  title: string;
  /** One sentence answering "why would I open this?". */
  purpose: string;
  group: ReportGroupKey;
  source: SourceKey;
  /** Field holding an ISO day. Reports without one ignore the period filter. */
  dateField?: string;
  dimensions: Dimension[];
  measures: Measure[];
  /** Measure keys shown as summary tiles, in order. */
  headline: string[];
  filters?: FilterKey[];
  chart?: ChartSpec;
  sort?: { key: string; dir: "asc" | "desc" };
  pageSize?: number;
  /** Column used to build a percentage bar in the table. */
  progressBar?: string;
};

export type ReportColumn = {
  key: string;
  label: string;
  format: ValueFormat;
  align: "left" | "right";
  decimals?: number;
  isDimension: boolean;
};

export type ReportRow = {
  id: string;
  /** The group's label, formatted for the paper. Not a key: never join on this. */
  dimension: string;
  /** Measure key → decimal string. A measure the period cannot answer is absent, not zero. */
  values: Record<string, string>;
};

export type ReportSummaryTile = {
  key: string;
  label: string;
  format: ValueFormat;
  value: string;
  previous: string | null;
  /** Percentage-point change for percent metrics, % change otherwise. */
  delta: number | null;
  decimals: number;
};

export type ReportPeriod = { from: string; to: string; days: number; label: string };

/**
 * The values a filter may take. `value` is what the server accepts back — an id for branch,
 * staff, register and category, the enum label for method and status — so a filter never
 * depends on two rows sharing a name.
 */
export type ReportFilterOptions = {
  branch: { value: string; label: string }[];
  staff: { value: string; label: string }[];
  register: { value: string; label: string }[];
  category: { value: string; label: string }[];
  method: { value: string; label: string }[];
  status: { value: string; label: string }[];
};

/** One line of the catalogue, as `GET /api/v1/reports` answers it. */
export type ReportCatalogueEntry = {
  id: string;
  title: string;
  purpose: string;
  group: ReportGroupKey;
  source: SourceKey;
  periodFilterable: boolean;
  dimensions: { key: string; label: string }[];
  measures: { key: string; label: string; format: ValueFormat }[];
  headline: string[];
  filters: FilterKey[];
  hasChart: boolean;
  /** Whether THIS caller's grants unlock it. The catalogue is not a privilege. */
  allowed: boolean;
  /** The grant that unlocks it, so a locked line can name who to ask. */
  requiredGrant: string;
  /** Roles holding that grant — read from the database, never a hard-coded list. */
  rolesThatCanRun: string[];
};

export type ReportCatalogue = {
  periodPresets: { key: string; label: string; days: number }[];
  /** The longest window the engine will aggregate in one request. */
  maxPeriodDays: number;
  groups: { key: ReportGroupKey; label: string; description: string }[];
  reports: ReportCatalogueEntry[];
  /** The span the shop's own trading covers, or null when nothing has been rung up yet. */
  dataRange: { from: string; to: string } | null;
};

export type ReportResult = {
  meta: {
    id: string;
    title: string;
    purpose: string;
    group: ReportGroupKey;
    generatedAt: string;
    /** Rows the aggregate walked, not rows returned — two years of lines answering in one row. */
    sourceRows: number;
    note?: string;
  };
  /** Null on a position report, which has no period to name and no previous window. */
  period: ReportPeriod | null;
  comparisonPeriod: ReportPeriod | null;
  /** Applied filter label → what it resolved to, for the footnote under the table. */
  appliedFilters: Record<string, string>;
  dimension: { key: string; label: string; options: { value: string; label: string }[] };
  filterOptions: ReportFilterOptions;
  columns: ReportColumn[];
  rows: ReportRow[];
  totals: Record<string, string>;
  summary: ReportSummaryTile[];
  chart: (ChartSpec & { data: Record<string, string>[] }) | null;
};

export type ReportQuery = {
  report: string;
  from: string;
  to: string;
  group: string;
  branch: string;
  staff: string;
  category: string;
  method: string;
  status: string;
  format: "json" | "csv";
};
