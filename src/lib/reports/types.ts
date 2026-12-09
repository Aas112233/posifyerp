// Contract between the report engine (server) and the report screens (client).
// Everything here is serialisable JSON — the client can render any report
// without knowing anything about the data behind it.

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

export type PreFilter = {
  field: string;
  equals?: string | number | boolean;
  in?: (string | number)[];
  greaterThan?: number;
};

export type ReportDefinition = {
  id: string;
  title: string;
  /** One sentence answering "why would I open this?". */
  purpose: string;
  group: ReportGroupKey;
  source: SourceKey;
  /** Field holding an ISO day. Reports without one ignore the period filter. */
  dateField?: string;
  /** Always-applied restriction, e.g. stock status for the reorder report. */
  preFilter?: PreFilter[];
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
  dimension: string;
  values: Record<string, number>;
};

export type ReportSummaryTile = {
  key: string;
  label: string;
  format: ValueFormat;
  value: number;
  previous: number | null;
  /** Percentage-point change for percent metrics, % change otherwise. */
  delta: number | null;
  decimals: number;
};

export type ReportPeriod = { from: string; to: string; days: number; label: string };

export type ReportFilterOptions = {
  branch: { value: string; label: string }[];
  staff: string[];
  register: string[];
  category: string[];
  method: string[];
  status: string[];
};

export type ReportResult = {
  meta: {
    id: string;
    title: string;
    purpose: string;
    group: ReportGroupKey;
    generatedAt: string;
    sourceRows: number;
    note?: string;
  };
  period: ReportPeriod;
  comparisonPeriod: ReportPeriod | null;
  appliedFilters: { branch?: string; staff?: string; category?: string; method?: string; status?: string };
  dimension: { key: string; label: string; options: { value: string; label: string }[] };
  filterOptions: ReportFilterOptions;
  columns: ReportColumn[];
  rows: ReportRow[];
  totals: Record<string, number>;
  summary: ReportSummaryTile[];
  chart: (ChartSpec & { data: Record<string, string | number>[] }) | null;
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
