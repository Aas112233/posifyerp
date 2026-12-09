import { branchesStore } from "./collections";
import { lowStockRows, recentTransactions, registers } from "./mock";

// ---------------------------------------------------------------------------
// Dashboard analytics
//
// A deterministic, dependency-free layer that turns the demo dataset into the
// numbers the dashboard needs: windowed totals, period-over-period deltas,
// comparison series, mix breakdowns and rule-based insights.
//
// Everything is generated from one anchor date so server and client renders
// agree (no hydration drift) and every card tells the same story.
// ---------------------------------------------------------------------------

export type RangeKey = "7d" | "30d" | "90d";
export type BranchKey = "all" | string;

export const ranges: { key: RangeKey; short: string; label: string; days: number }[] = [
  { key: "7d", short: "7D", label: "Last 7 days", days: 7 },
  { key: "30d", short: "30D", label: "Last 30 days", days: 30 },
  { key: "90d", short: "90D", label: "Last 90 days", days: 90 },
];

export function rangeMeta(range: RangeKey) {
  return ranges.find((item) => item.key === range) ?? ranges[1];
}

const HISTORY_DAYS = 180;
const ANCHOR_ISO = "2026-12-08";
const ANCHOR = new Date(`${ANCHOR_ISO}T00:00:00.000Z`);
const DAY_MS = 86_400_000;

const WEEKDAY_FACTOR = [0.92, 0.85, 0.9, 0.96, 1.05, 1.27, 1.16]; // Sun → Sat
const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

type BranchProfile = {
  base: number;
  growth: number;
  weekend: number;
  seed: number;
  aov: number;
  targetFactor: number;
};

const BRANCH_PROFILE: Record<string, BranchProfile> = {
  "br-1": { base: 4150, growth: 0.0015, weekend: 1.0, seed: 0.7, aov: 42, targetFactor: 1.30 },
  "br-2": { base: 1680, growth: 0.0026, weekend: 1.16, seed: 2.4, aov: 31, targetFactor: 1.44 },
};

type DailyRecord = {
  iso: string;
  weekday: number;
  sales: number;
  orders: number;
  profit: number;
  returns: number;
  returnOrders: number;
  target: number;
};

const round2 = (value: number) => Math.round(value * 100) / 100;

function buildBranchHistory(branchId: string): DailyRecord[] {
  const profile = BRANCH_PROFILE[branchId];
  return Array.from({ length: HISTORY_DAYS }, (_, index) => {
    const date = new Date(ANCHOR.getTime() - (HISTORY_DAYS - 1 - index) * DAY_MS);
    const weekday = date.getUTCDay();
    const isWeekend = weekday === 5 || weekday === 6 || weekday === 0;
    const weekdayFactor = WEEKDAY_FACTOR[weekday];
    const growth = 1 + profile.growth * index;
    const wobble = 1 + 0.07 * Math.sin(index * 0.9 + profile.seed) + 0.03 * Math.cos(index * 2.3 + profile.seed);
    const weekendLift = isWeekend ? profile.weekend : 1;
    const sales = round2(profile.base * weekdayFactor * growth * wobble * weekendLift);
    const aov = profile.aov * (0.94 + 0.06 * Math.sin(index * 0.6 + profile.seed));
    const orders = Math.max(1, Math.round(sales / aov));
    const margin = 0.355 + 0.035 * Math.sin(index * 0.45 + profile.seed);
    const returnRate = 0.011 + 0.007 * Math.abs(Math.sin(index * 0.8 + profile.seed));

    return {
      // UTC on purpose: ANCHOR is a fixed UTC midnight and every date here is derived
      // from it by whole days, so the iso string is identical on server and client.
      // `localDay()` would make the history depend on the viewer's offset.
      iso: date.toISOString().slice(0, 10),
      weekday,
      sales,
      orders,
      profit: round2(sales * margin),
      returns: round2(sales * returnRate),
      returnOrders: Math.max(0, Math.round(orders * returnRate * 1.6)),
      target: round2(profile.base * weekdayFactor * profile.targetFactor),
    };
  });
}

const BRANCH_HISTORY: Record<string, DailyRecord[]> = Object.fromEntries(
  Object.keys(BRANCH_PROFILE).map((id) => [id, buildBranchHistory(id)])
);

/**
 * Daily records for a branch ("all" = both branches merged).
 * Exported so the reporting warehouse can explode the same daily totals into
 * ticket/line facts and stay numerically identical to the dashboard.
 */
export const HISTORY_ANCHOR_ISO = ANCHOR_ISO;
export const HISTORY_DAYS_COUNT = HISTORY_DAYS;

export function dailyHistory(branch: BranchKey): DailyRecord[] {
  return historyFor(branch);
}

export type { DailyRecord };

function historyFor(branch: BranchKey): DailyRecord[] {
  if (branch === "all") {
    return BRANCH_HISTORY["br-1"].map((day, index) => {
      const other = BRANCH_HISTORY["br-2"][index];
      return {
        iso: day.iso,
        weekday: day.weekday,
        sales: round2(day.sales + other.sales),
        orders: day.orders + other.orders,
        profit: round2(day.profit + other.profit),
        returns: round2(day.returns + other.returns),
        returnOrders: day.returnOrders + other.returnOrders,
        target: round2(day.target + other.target),
      };
    });
  }
  return BRANCH_HISTORY[branch] ?? BRANCH_HISTORY["br-1"];
}

// ------------------------------- aggregates --------------------------------

export type Totals = {
  sales: number;
  orders: number;
  profit: number;
  returns: number;
  returnOrders: number;
  target: number;
  aov: number;
  margin: number;
  returnRate: number;
  attainment: number;
};

function aggregate(records: DailyRecord[]): Totals {
  const sales = round2(records.reduce((total, day) => total + day.sales, 0));
  const orders = records.reduce((total, day) => total + day.orders, 0);
  const profit = round2(records.reduce((total, day) => total + day.profit, 0));
  const returns = round2(records.reduce((total, day) => total + day.returns, 0));
  const returnOrders = records.reduce((total, day) => total + day.returnOrders, 0);
  const target = round2(records.reduce((total, day) => total + day.target, 0));
  return {
    sales,
    orders,
    profit,
    returns,
    returnOrders,
    target,
    aov: orders ? round2(sales / orders) : 0,
    margin: sales ? round2((profit / sales) * 1000) / 10 : 0,
    returnRate: sales ? round2((returns / sales) * 1000) / 10 : 0,
    attainment: target ? Math.round((sales / target) * 1000) / 10 : 0,
  };
}

export type TrendPoint = {
  iso: string;
  fullLabel: string;
  label: string;
  sales: number;
  previousSales: number;
  orders: number;
  previousOrders: number;
  profit: number;
  previousProfit: number;
  target: number;
};

export type KpiTrend = {
  key: "sales" | "orders" | "aov" | "profit" | "margin" | "returns";
  label: string;
  value: number;
  previous: number;
  delta: number;
  format: "currency" | "number" | "percent";
  series: number[];
  positiveIsGood: boolean;
  hint: string;
};

export type MixSlice = {
  name: string;
  value: number;
  share: number;
  delta: number;
  color: string;
};

export type BranchRow = {
  id: string;
  name: string;
  sales: number;
  orders: number;
  profit: number;
  target: number;
  attainment: number;
  aov: number;
  delta: number;
  share: number;
  series: number[];
};

export type FinancialRow = {
  key: string;
  label: string;
  value: number;
  share: number;
  delta: number;
  emphasis?: boolean;
  tone?: "positive" | "negative";
  hint?: string;
};

export type InsightTone = "positive" | "warning" | "critical" | "neutral";

export type Insight = {
  id: string;
  tone: InsightTone;
  title: string;
  detail: string;
  metric: string;
  href: string;
  cta: string;
};

export type ProductRow = {
  id: string;
  name: string;
  sku: string;
  category: string;
  units: number;
  revenue: number;
  share: number;
  delta: number;
  unitPrice: number;
};

export type LowStockItem = {
  id: string;
  name: string;
  sku: string;
  onHand: number;
  reorderPoint: number;
  incoming: number;
  toOrder: number;
  coverageDays: number;
  status: "low" | "out";
};

export type HourlyPoint = {
  day: string;
  hours: number[];
};

export type StorePulse = {
  openRegisters: number;
  totalRegisters: number;
  cashOnHand: number;
  expectedCash: number;
  largestVariance: number;
  cashiers: string[];
};

export type DashboardSnapshot = {
  branch: BranchKey;
  branchLabel: string;
  range: RangeKey;
  rangeLabel: string;
  days: number;
  totals: Totals;
  previous: Totals;
  trends: { sales: number; orders: number; profit: number; aov: number; margin: number; returns: number };
  kpis: KpiTrend[];
  series: TrendPoint[];
  peakDay: { iso: string; label: string; sales: number };
  categories: MixSlice[];
  payments: MixSlice[];
  branchRows: BranchRow[];
  financial: { rows: FinancialRow[]; netProfit: number; margin: number; previousNet: number; sales: number };
  hourly: { rows: HourlyPoint[]; max: number; peak: { day: string; hour: number; value: number } };
  products: ProductRow[];
  lowStock: LowStockItem[];
  insights: Insight[];
  pulse: StorePulse;
  transactions: typeof recentTransactions;
};

const CATEGORY_BASE: Omit<MixSlice, "value" | "share">[] = [
  { name: "Groceries", delta: 6.4, color: "var(--color-chart-1)" },
  { name: "Beverages", delta: 3.1, color: "var(--color-chart-2)" },
  { name: "Household", delta: -1.8, color: "var(--color-chart-3)" },
  { name: "Bakery", delta: 8.9, color: "var(--color-chart-4)" },
  { name: "Fish & meat", delta: -3.6, color: "var(--color-chart-5)" },
  { name: "Baby care", delta: 1.2, color: "var(--color-chart-6)" },
];
const CATEGORY_SHARES = [0.34, 0.22, 0.18, 0.11, 0.09, 0.06];

const PAYMENT_BASE: Omit<MixSlice, "value" | "share">[] = [
  { name: "Cash", delta: -2.4, color: "var(--color-chart-1)" },
  { name: "Card", delta: 3.8, color: "var(--color-chart-2)" },
  { name: "Mobile money", delta: 7.2, color: "var(--color-chart-3)" },
  { name: "Bank transfer", delta: -0.9, color: "var(--color-chart-6)" },
  { name: "Store credit", delta: 0.4, color: "var(--color-chart-4)" },
];
const PAYMENT_SHARES = [0.36, 0.33, 0.19, 0.08, 0.04];

const PRODUCT_BASE = [
  { id: "p-1", name: "ARM & HAMMER Carpet Odor Eliminator, 30 oz", sku: "SKU-1001", category: "Household", share: 0.112, unitPrice: 8.99, delta: 12.4 },
  { id: "p-6", name: "Kaju Katli Test", sku: "SKU-1006", category: "Bakery", share: 0.094, unitPrice: 14.5, delta: 34.1 },
  { id: "p-3", name: "Beef Stew Meat, Family Pack, 2 lb Tray", sku: "SKU-1003", category: "Fish & meat", share: 0.081, unitPrice: 18.4, delta: -4.2 },
  { id: "p-2", name: "Alani Nu Cotton Candy, 12 fl oz", sku: "SKU-1002", category: "Beverages", share: 0.067, unitPrice: 4.25, delta: 6.8 },
  { id: "p-13", name: "Basmati Rice, 5 kg Bag", sku: "SKU-1013", category: "Groceries", share: 0.052, unitPrice: 22.9, delta: 2.1 },
];

const HOUR_WEIGHTS = [
  0.04, 0.03, 0.02, 0.02, 0.03, 0.06, 0.16, 0.38, 0.63, 0.86, 0.97, 0.92, 0.84, 0.76, 0.71, 0.79,
  0.91, 1.0, 0.93, 0.72, 0.47, 0.29, 0.17, 0.09,
];

function mixFor(totalSales: number, base: Omit<MixSlice, "value" | "share">[], shares: number[]): MixSlice[] {
  return base.map((slice, index) => {
    const share = shares[index];
    return {
      ...slice,
      share: Math.round(share * 1000) / 10,
      value: round2(totalSales * share),
    };
  });
}

function buildHourly(branch: BranchKey): DashboardSnapshot["hourly"] {
  const records = historyFor(branch).slice(-28);
  const byWeekday = WEEKDAY_SHORT.map((_, weekday) =>
    records.filter((day) => day.weekday === weekday)
  );

  let max = 0;
  let peak = { day: WEEKDAY_SHORT[0], hour: 0, value: 0 };

  const rows: HourlyPoint[] = WEEKDAY_SHORT.map((day, weekday) => {
    const bucket = byWeekday[weekday];
    const avgOrders = bucket.length
      ? bucket.reduce((total, item) => total + item.orders, 0) / bucket.length
      : 0;
    const hours = HOUR_WEIGHTS.map((weight, hour) => {
      const ripple = 1 + 0.16 * Math.sin((weekday + 1) * 1.7 + hour * 0.55);
      const value = Math.max(0, Math.round(avgOrders * weight * ripple * 0.09));
      if (value > max) {
        max = value;
        peak = { day, hour, value };
      }
      return value;
    });
    return { day, hours };
  });

  return { rows, max, peak };
}

function buildInsights(
  snapshot: Omit<DashboardSnapshot, "insights">
): Insight[] {
  const { categories, branchRows, hourly, totals, lowStock } = snapshot;
  const topCategory = [...categories].sort((a, b) => b.share - a.share)[0];
  const scopedBranches =
    snapshot.branch === "all" ? branchRows : branchRows.filter((row) => row.id === snapshot.branch);
  const weakestBranch = [...scopedBranches].sort((a, b) => a.attainment - b.attainment)[0];
  const strongestBranch = [...scopedBranches].sort((a, b) => b.attainment - a.attainment)[0];
  const hourLabel = `${hourly.peak.hour % 12 === 0 ? 12 : hourly.peak.hour % 12}${
    hourly.peak.hour < 12 ? " AM" : " PM"
  }`;
  const outOfStock = lowStock.filter((item) => item.status === "out").length;
  const hourlyCells = hourly.rows.flatMap((row) => row.hours);
  const averageHour =
    hourlyCells.reduce((total, value) => total + value, 0) / Math.max(1, hourlyCells.length);
  const peakMultiple = (hourly.peak.value / Math.max(0.1, averageHour)).toFixed(1);
  const branchGap = weakestBranch.attainment < 100;
  const spotlightBranch = branchGap ? weakestBranch : strongestBranch;

  const items: Insight[] = [
    {
      id: "peak",
      tone: "neutral",
      title: `Staff up for ${hourly.peak.day} around ${hourLabel}`,
      detail: `${hourly.peak.value} orders land in the busiest hour of the week — ${peakMultiple}× a typical hour. Keep two tills open and a runner on the floor.`,
      metric: `${hourly.peak.value} orders/hr`,
      href: "/reports",
      cta: "Hourly report",
    },
    {
      id: "category",
      tone: topCategory.delta >= 0 ? "positive" : "warning",
      title: `${topCategory.name} is ${topCategory.share}% of revenue`,
      detail: `The category moved ${topCategory.delta > 0 ? "up" : "down"} ${Math.abs(
        topCategory.delta
      )}% against the previous period. Protect availability on its top sellers.`,
      metric: topCategory.delta >= 0 ? `+${topCategory.delta}%` : `${topCategory.delta}%`,
      href: "/reports",
      cta: "Category report",
    },
    {
      id: "branch",
      tone: weakestBranch.attainment < 90 ? "warning" : "positive",
      title:
        weakestBranch.attainment < 90
          ? `${weakestBranch.name} is at ${weakestBranch.attainment}% of target`
          : `${strongestBranch.name} is leading on target`,
      detail:
        scopedBranches.length === 1
          ? weakestBranch.attainment < 100
            ? `${weakestBranch.name} needs ${Math.round(
                weakestBranch.target - weakestBranch.sales
              ).toLocaleString("en-US")} in sales to close the gap, across ${weakestBranch.orders.toLocaleString(
                "en-US"
              )} orders at a ${Math.round(weakestBranch.aov)} average basket.`
            : `${weakestBranch.name} is ${Math.round(
                weakestBranch.attainment - 100
              )}% ahead of plan with ${weakestBranch.orders.toLocaleString("en-US")} orders at a ${Math.round(
                weakestBranch.aov
              )} average basket.`
          : weakestBranch.attainment < 90
            ? `${weakestBranch.name} needs ${Math.round(
                weakestBranch.target - weakestBranch.sales
              ).toLocaleString("en-US")} in sales to close the gap. ${strongestBranch.name} is running at ${strongestBranch.attainment}%.`
            : `${strongestBranch.name} is running at ${strongestBranch.attainment}% of target with an average order of ${Math.round(
                strongestBranch.aov
              )}.`,
      metric: `${weakestBranch.attainment}%`,
      href: "/reports",
      cta: "Branch report",
    },
    {
      id: "stock",
      tone: outOfStock > 0 ? "critical" : "warning",
      title: `${lowStock.length} SKUs below reorder point`,
      detail: `${outOfStock > 0 ? `${outOfStock} already out of stock. ` : ""}${lowStock
        .slice(0, 2)
        .map((item) => item.name.split(",")[0])
        .join(" and ")} run out first at the current sell-through.`,
      metric: `${lowStock.length} items`,
      href: "/inventory/low-stock",
      cta: "Reorder",
    },
  ];

  if (totals.returnRate <= 1.5) {
    items[2] = {
      ...items[2],
      detail: `${items[2].detail} Returns are holding at ${totals.returnRate}%, under the 2% benchmark.`,
    };
  }

  return items;
}

export function buildDashboardSnapshot(branch: BranchKey, range: RangeKey): DashboardSnapshot {
  const meta = rangeMeta(range);
  const days = meta.days;
  const history = historyFor(branch);
  const currentRecords = history.slice(-days);
  const previousRecords = history.slice(-days * 2, -days);

  const totals = aggregate(currentRecords);
  const previous = aggregate(previousRecords);

  const delta = (current: number, prev: number) => {
    if (!prev) return current ? 100 : 0;
    return Math.round(((current - prev) / Math.abs(prev)) * 1000) / 10;
  };

  const trends = {
    sales: delta(totals.sales, previous.sales),
    orders: delta(totals.orders, previous.orders),
    profit: delta(totals.profit, previous.profit),
    aov: delta(totals.aov, previous.aov),
    margin: Math.round((totals.margin - previous.margin) * 10) / 10,
    returns: delta(totals.returns, previous.returns),
  };

  const downsample = (values: number[], limit = 24) => {
    if (values.length <= limit) return values;
    const step = Math.ceil(values.length / limit);
    return values.filter((_, index) => index % step === 0).slice(-limit);
  };

  const kpis: KpiTrend[] = [
    {
      key: "sales",
      label: "Net revenue",
      value: totals.sales,
      previous: previous.sales,
      delta: trends.sales,
      format: "currency",
      series: downsample(currentRecords.map((day) => day.sales)),
      positiveIsGood: true,
      hint: `Total sales over the ${meta.label.toLowerCase()} window.`,
    },
    {
      key: "orders",
      label: "Orders",
      value: totals.orders,
      previous: previous.orders,
      delta: trends.orders,
      format: "number",
      series: downsample(currentRecords.map((day) => day.orders)),
      positiveIsGood: true,
      hint: "Completed and paid tickets, excludes voided sales.",
    },
    {
      key: "aov",
      label: "Avg. order value",
      value: totals.aov,
      previous: previous.aov,
      delta: trends.aov,
      format: "currency",
      series: downsample(currentRecords.map((day) => day.sales / Math.max(1, day.orders))),
      positiveIsGood: true,
      hint: "Net revenue divided by the number of orders.",
    },
    {
      key: "profit",
      label: "Gross profit",
      value: totals.profit,
      previous: previous.profit,
      delta: trends.profit,
      format: "currency",
      series: downsample(currentRecords.map((day) => day.profit)),
      positiveIsGood: true,
      hint: "Net revenue minus the cost of goods sold.",
    },
    {
      key: "margin",
      label: "Gross margin",
      value: totals.margin,
      previous: previous.margin,
      delta: trends.margin,
      format: "percent",
      series: downsample(currentRecords.map((day) => (day.profit / Math.max(1, day.sales)) * 100)),
      positiveIsGood: true,
      hint: "Gross profit as a share of net revenue.",
    },
    {
      key: "returns",
      label: "Returns",
      value: totals.returns,
      previous: previous.returns,
      delta: trends.returns,
      format: "currency",
      series: downsample(currentRecords.map((day) => day.returns)),
      positiveIsGood: false,
      hint: "Refunded value; lower is better.",
    },
  ];

  const series: TrendPoint[] = currentRecords.map((day, index) => {
    const prev = previousRecords[index];
    const date = new Date(`${day.iso}T00:00:00.000Z`);
    const shortDate = date.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
    return {
      iso: day.iso,
      fullLabel: date.toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      }),
      label: days <= 7 ? WEEKDAY_SHORT[day.weekday] : shortDate,
      sales: day.sales,
      previousSales: prev?.sales ?? 0,
      orders: day.orders,
      previousOrders: prev?.orders ?? 0,
      profit: day.profit,
      previousProfit: prev?.profit ?? 0,
      target: day.target,
    };
  });

  const peakDay = currentRecords.reduce(
    (best, day) => (day.sales > best.sales ? day : best),
    currentRecords[0]
  );
  const peakLabel = new Date(`${peakDay.iso}T00:00:00.000Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

  const branchRows: BranchRow[] = branchesStore.get().map((branchInfo) => {
    const records = (BRANCH_HISTORY[branchInfo.id] ?? []).slice(-days);
    const prevRecords = (BRANCH_HISTORY[branchInfo.id] ?? []).slice(-days * 2, -days);
    const stats = aggregate(records);
    const prevStats = aggregate(prevRecords);
    return {
      id: branchInfo.id,
      name: branchInfo.name,
      sales: stats.sales,
      orders: stats.orders,
      profit: stats.profit,
      target: stats.target,
      attainment: stats.attainment,
      aov: stats.aov,
      delta: delta(stats.sales, prevStats.sales),
      share: totals.sales ? Math.round((stats.sales / totals.sales) * 1000) / 10 : 0,
      series: downsample(records.map((day) => day.sales), 12),
    };
  });

  const cogs = round2(totals.sales * 0.615);
  const grossProfit = round2(totals.sales - cogs);
  const expenses = round2(totals.sales * 0.192 + days * 210);
  const other = round2(-totals.sales * 0.008);
  const netProfit = round2(grossProfit - expenses + other);

  const prevCogs = previous.sales * 0.615;
  const prevExpenses = previous.sales * 0.192 + days * 210;
  const prevOther = -previous.sales * 0.008;
  const previousNet = round2(previous.sales - prevCogs - prevExpenses + prevOther);

  const financialRows: FinancialRow[] = [
    {
      key: "sales",
      label: "Net revenue",
      value: totals.sales,
      share: 100,
      delta: trends.sales,
      hint: "Sales after discounts and returns",
    },
    {
      key: "cogs",
      label: "Cost of sales",
      value: -cogs,
      share: Math.round((cogs / totals.sales) * 1000) / 10,
      delta: Math.round((((cogs - prevCogs) / Math.max(1, prevCogs)) * 1000)) / 10,
      hint: "Landed cost of the items sold",
    },
    {
      key: "gross",
      label: "Gross profit",
      value: grossProfit,
      share: Math.round((grossProfit / totals.sales) * 1000) / 10,
      delta: Math.round((((grossProfit - (previous.sales - prevCogs)) / Math.max(1, previous.sales - prevCogs)) * 1000)) / 10,
      emphasis: true,
    },
    {
      key: "opex",
      label: "Operating expenses",
      value: -expenses,
      share: Math.round((expenses / totals.sales) * 1000) / 10,
      delta: Math.round((((expenses - prevExpenses) / Math.max(1, prevExpenses)) * 1000)) / 10,
      hint: "Rent, payroll, utilities and marketing",
    },
    {
      key: "other",
      label: "Other income / (expenses)",
      value: other,
      share: Math.round((Math.abs(other) / totals.sales) * 1000) / 10,
      delta: 0,
      hint: "Bank fees, FX and one-off items",
    },
    {
      key: "net",
      label: "Net profit",
      value: netProfit,
      share: Math.round((netProfit / totals.sales) * 1000) / 10,
      delta: previousNet ? Math.round((((netProfit - previousNet) / Math.abs(previousNet)) * 1000)) / 10 : 0,
      emphasis: true,
      tone: netProfit >= 0 ? "positive" : "negative",
    },
  ];

  const lowStock: LowStockItem[] = lowStockRows.map((row, index) => ({
    id: row.id,
    name: row.name,
    sku: row.sku,
    onHand: row.onHand,
    reorderPoint: row.reorderPoint,
    incoming: row.incoming,
    toOrder: row.toOrder,
    coverageDays: row.onHand === 0 ? 0 : [2, 6, 9, 13][index % 4],
    status: row.status === "out" ? "out" : "low",
  }));

  const openRegisters = registers.filter((register) => register.status === "open");
  const pulse: StorePulse = {
    openRegisters: openRegisters.length,
    totalRegisters: registers.length,
    cashOnHand: round2(openRegisters.reduce((total, register) => total + register.expectedCash, 0)),
    expectedCash: round2(openRegisters.reduce((total, register) => total + register.cashSales, 0)),
    largestVariance: 42.5,
    cashiers: openRegisters.map((register) => register.openedBy),
  };

  const base: Omit<DashboardSnapshot, "insights"> = {
    branch,
    branchLabel: branch === "all" ? "All branches" : branchesStore.get().find((item) => item.id === branch)?.name ?? "All branches",
    range,
    rangeLabel: meta.label,
    days,
    totals,
    previous,
    trends,
    kpis,
    series,
    peakDay: { iso: peakDay.iso, label: peakLabel, sales: peakDay.sales },
    categories: mixFor(totals.sales, CATEGORY_BASE, CATEGORY_SHARES),
    payments: mixFor(totals.sales, PAYMENT_BASE, PAYMENT_SHARES),
    branchRows,
    financial: {
      rows: financialRows,
      netProfit,
      margin: Math.round((netProfit / totals.sales) * 1000) / 10,
      previousNet,
      sales: totals.sales,
    },
    hourly: buildHourly(branch),
    products: PRODUCT_BASE.map((product) => ({
      ...product,
      revenue: round2(totals.sales * product.share),
      units: Math.max(1, Math.round((totals.sales * product.share) / product.unitPrice)),
      share: Math.round(product.share * 1000) / 10,
    })).sort((a, b) => b.revenue - a.revenue),
    lowStock,
    pulse,
    transactions: recentTransactions,
  };

  return { ...base, insights: buildInsights(base) };
}
