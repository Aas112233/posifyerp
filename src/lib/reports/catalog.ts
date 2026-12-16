import type { ReportDefinition, ReportGroupKey, ReportGroups } from "./types";

// The catalogue. Metadata only — safe to import from client components, and it
// contains no data, so nothing leaks into the browser bundle beyond labels.
//
// WHAT A DEFINITION IS AND IS NOT
//   It is the *shape* of a report: what it is grouped by, which measures it shows, how each
//   one reads. It is not the SQL. Every number here comes from `lib/server/services/report-sql.ts`,
//   which decides how the figure is produced; this file only says how it is presented. A
//   measure key with no column behind it in that file is a bug the build will not catch, which
//   is why `reportSpecs` is keyed by these ids and `verify:reports` runs every one of them.
//
//   `source` names the domain the report answers questions about — the line of the till, the
//   shelf, the supplier's paper — not a table. Several of them read more than one table to
//   produce one honest figure (a sale's revenue comes from `sale_items`, its VAT from `sales`).

export const periodPresets = [
  { key: "today", label: "Today", days: 1 },
  { key: "7d", label: "7 days", days: 7 },
  { key: "30d", label: "30 days", days: 30 },
  { key: "90d", label: "90 days", days: 90 },
  { key: "mtd", label: "Month to date", days: 0 },
  // A year, not "all data": the engine refuses a window longer than `MAX_PERIOD_DAYS`, and a
  // preset that is always refused is a control that lies.
  { key: "12m", label: "12 months", days: 365 },
] as const;

export type PeriodPresetKey = (typeof periodPresets)[number]["key"];

export const reportGroups: ReportGroups = [
  { key: "sales", label: "Sales", description: "What sold, who sold it and how it was paid for" },
  { key: "inventory", label: "Inventory", description: "What is on the shelves, what moved and what to reorder" },
  { key: "purchasing", label: "Purchasing", description: "Supplier commitments, receipts and money owed" },
  { key: "finance", label: "Finance", description: "Profit, VAT, spending and balances owed to you" },
  { key: "staff", label: "Staff", description: "Drawer performance and attendance" },
];

const saleDimensions = [
  { key: "day", label: "Day", field: "date", format: "date" as const },
  { key: "week", label: "Week", field: "week", format: "date" as const },
  { key: "month", label: "Month", field: "month", format: "date" as const },
];

const sales: ReportDefinition[] = [
  {
    id: "sales-summary",
    title: "Sales summary",
    purpose: "Revenue, orders, discounts and margin per day, week or month — with the previous period alongside.",
    group: "sales",
    source: "saleLines",
    dateField: "date",
    dimensions: saleDimensions,
    measures: [
      { kind: "countDistinct", key: "orders", label: "Orders", format: "number", field: "receiptNo" },
      { kind: "sum", key: "units", label: "Units", format: "quantity", field: "quantity" },
      { kind: "sum", key: "gross", label: "Gross sales", format: "currency", field: "gross" },
      { kind: "sum", key: "discounts", label: "Discounts", format: "currency", field: "discount" },
      { kind: "sum", key: "net", label: "Net sales", format: "currency", field: "net" },
      { kind: "sum", key: "tax", label: "VAT", format: "currency", field: "tax" },
      { kind: "sum", key: "cost", label: "Cost of sales", format: "currency", field: "cost" },
      // A refund is its own document (`sale_returns`) dated the day the goods came back, so it
      // is not already inside the two figures above. Without it, a month with a big return
      // reads as a better month than it was.
      { kind: "sum", key: "refunds", label: "Refunds", format: "currency", field: "refunds" },
      {
        kind: "difference",
        key: "netAfterRefunds",
        label: "Net after refunds",
        format: "currency",
        numerator: "net",
        denominator: "refunds",
      },
      { kind: "difference", key: "profit", label: "Gross profit", format: "currency", numerator: "net", denominator: "cost" },
      { kind: "ratio", key: "margin", label: "Margin", format: "percent", numerator: "profit", denominator: "net", scale: 100, decimals: 1 },
      { kind: "ratio", key: "basket", label: "Avg. order", format: "currency", numerator: "net", denominator: "orders", decimals: 2 },
    ],
    headline: ["net", "orders", "basket", "profit", "margin"],
    filters: ["branch", "staff", "method"],
    chart: {
      type: "composed",
      label: "Net sales and orders",
      series: [
        { measure: "net", label: "Net sales", color: "var(--color-chart-1)", axis: "left" },
        { measure: "orders", label: "Orders", color: "var(--color-chart-2)", axis: "right" },
      ],
    },
    sort: { key: "__dimension", dir: "asc" },
    progressBar: "net",
  },
  {
    id: "sales-by-product",
    title: "Sales by product",
    purpose: "Best and worst sellers by units, revenue and margin, so you know what to reorder and what to drop.",
    group: "sales",
    source: "saleLines",
    dateField: "date",
    dimensions: [
      { key: "product", label: "Product", field: "productName" },
      { key: "sku", label: "SKU", field: "sku" },
      { key: "category", label: "Category", field: "categoryName" },
    ],
    measures: [
      { kind: "sum", key: "units", label: "Units", format: "quantity", field: "quantity" },
      { kind: "countDistinct", key: "orders", label: "Tickets", format: "number", field: "receiptNo" },
      { kind: "sum", key: "net", label: "Net sales", format: "currency", field: "net" },
      { kind: "sum", key: "cost", label: "Cost", format: "currency", field: "cost" },
      { kind: "difference", key: "profit", label: "Gross profit", format: "currency", numerator: "net", denominator: "cost" },
      { kind: "ratio", key: "margin", label: "Margin", format: "percent", numerator: "profit", denominator: "net", scale: 100, decimals: 1 },
      { kind: "share", key: "share", label: "% of sales", format: "percent", of: "net", decimals: 1 },
    ],
    headline: ["net", "units", "profit", "margin"],
    filters: ["branch", "category"],
    chart: {
      type: "bar",
      label: "Top 10 products by net sales",
      limit: 10,
      series: [{ measure: "net", label: "Net sales", color: "var(--color-chart-1)" }],
    },
    sort: { key: "net", dir: "desc" },
    progressBar: "net",
  },
  {
    id: "sales-by-category",
    title: "Sales by category",
    purpose: "Category mix and profitability — where the revenue actually comes from.",
    group: "sales",
    source: "saleLines",
    dateField: "date",
    dimensions: [{ key: "category", label: "Category", field: "categoryName" }],
    measures: [
      { kind: "sum", key: "net", label: "Net sales", format: "currency", field: "net" },
      { kind: "sum", key: "units", label: "Units", format: "quantity", field: "quantity" },
      { kind: "sum", key: "cost", label: "Cost", format: "currency", field: "cost" },
      { kind: "difference", key: "profit", label: "Gross profit", format: "currency", numerator: "net", denominator: "cost" },
      { kind: "ratio", key: "margin", label: "Margin", format: "percent", numerator: "profit", denominator: "net", scale: 100, decimals: 1 },
      { kind: "share", key: "share", label: "% of sales", format: "percent", of: "net", decimals: 1 },
    ],
    headline: ["net", "margin"],
    filters: ["branch"],
    chart: {
      type: "pie",
      label: "Revenue share by category",
      series: [{ measure: "net", label: "Net sales", color: "var(--color-chart-1)" }],
    },
    sort: { key: "net", dir: "desc" },
    progressBar: "net",
  },
  {
    id: "sales-by-payment",
    title: "Payment methods",
    purpose: "Tender mix and average basket per method — what to reconcile in cash, bank and wallets.",
    group: "sales",
    source: "saleLines",
    dateField: "date",
    dimensions: [{ key: "method", label: "Payment method", field: "method" }],
    // The figure is `tendered`, not `net`, and the word matters: a payment row records what the
    // customer handed over, VAT included. Nothing on a receipt says how a sale's VAT split across
    // the card and the cash that paid for it, so the method mix can only honestly report the
    // charged amount — and calling it "Net sales" would make this screen disagree with the sales
    // summary about the shop's own revenue.
    measures: [
      { kind: "countDistinct", key: "orders", label: "Orders", format: "number", field: "receiptNo" },
      { kind: "sum", key: "tendered", label: "Amount tendered", format: "currency", field: "tendered" },
      { kind: "ratio", key: "basket", label: "Avg. order", format: "currency", numerator: "tendered", denominator: "orders", decimals: 2 },
      { kind: "share", key: "share", label: "% of tender", format: "percent", of: "tendered", decimals: 1 },
    ],
    headline: ["tendered", "orders"],
    filters: ["branch"],
    chart: {
      type: "pie",
      label: "Tender mix",
      series: [{ measure: "tendered", label: "Amount tendered", color: "var(--color-chart-1)" }],
    },
    sort: { key: "tendered", dir: "desc" },
    progressBar: "tendered",
  },
  {
    id: "sales-by-staff",
    title: "Sales by cashier",
    purpose: "Revenue, basket size and returns per cashier — coaching and incentive evidence.",
    group: "sales",
    source: "saleLines",
    dateField: "date",
    dimensions: [
      { key: "staff", label: "Cashier", field: "staffName" },
      { key: "register", label: "Register", field: "registerName" },
    ],
    measures: [
      { kind: "countDistinct", key: "orders", label: "Orders", format: "number", field: "receiptNo" },
      { kind: "sum", key: "net", label: "Net sales", format: "currency", field: "net" },
      { kind: "ratio", key: "basket", label: "Avg. order", format: "currency", numerator: "net", denominator: "orders", decimals: 2 },
      { kind: "sum", key: "gross", label: "Gross sales", format: "currency", field: "gross" },
      { kind: "sum", key: "discounts", label: "Discounts given", format: "currency", field: "discount" },
      {
        kind: "countDistinct",
        key: "returns",
        label: "Returned tickets",
        format: "number",
        field: "receiptNo",
        when: { field: "status", equals: "returned" },
      },
      { kind: "ratio", key: "discountRate", label: "Discount rate", format: "percent", numerator: "discounts", denominator: "gross", scale: 100, decimals: 1 },
    ],
    headline: ["net", "orders", "basket", "returns"],
    filters: ["branch", "register"],
    chart: {
      type: "bar",
      label: "Net sales by cashier",
      series: [{ measure: "net", label: "Net sales", color: "var(--color-chart-3)" }],
    },
    sort: { key: "net", dir: "desc" },
    progressBar: "net",
  },
  {
    id: "sales-by-hour",
    title: "Sales by hour",
    purpose: "Volume by hour of day — the staffing decision made visible.",
    group: "sales",
    source: "saleLines",
    dateField: "date",
    dimensions: [
      { key: "hour", label: "Hour", field: "hour", format: "number" },
      { key: "weekday", label: "Weekday", field: "weekday", format: "number" },
    ],
    measures: [
      { kind: "countDistinct", key: "orders", label: "Orders", format: "number", field: "receiptNo" },
      { kind: "sum", key: "net", label: "Net sales", format: "currency", field: "net" },
      { kind: "ratio", key: "basket", label: "Avg. order", format: "currency", numerator: "net", denominator: "orders", decimals: 2 },
    ],
    headline: ["orders", "net"],
    filters: ["branch"],
    chart: {
      type: "bar",
      label: "Orders by hour of day",
      series: [{ measure: "orders", label: "Orders", color: "var(--color-chart-4)" }],
    },
    sort: { key: "__dimension", dir: "asc" },
    progressBar: "orders",
  },
];

const inventory: ReportDefinition[] = [
  {
    id: "stock-valuation",
    title: "Stock valuation",
    purpose: "What the shelves are worth at cost and at retail, per item and branch.",
    group: "inventory",
    source: "stockLevels",
    dimensions: [
      { key: "product", label: "Product", field: "productName" },
      { key: "branch", label: "Branch", field: "branchName" },
      { key: "status", label: "Stock status", field: "status" },
    ],
    measures: [
      { kind: "sum", key: "onHand", label: "On hand", format: "quantity", field: "onHand" },
      { kind: "sum", key: "incoming", label: "Incoming", format: "quantity", field: "incoming" },
      { kind: "sum", key: "costValue", label: "Value at cost", format: "currency", field: "costValue" },
      { kind: "sum", key: "retailValue", label: "Value at retail", format: "currency", field: "retailValue" },
      {
        kind: "difference",
        key: "potential",
        label: "Potential margin",
        format: "currency",
        numerator: "retailValue",
        denominator: "costValue",
      },
    ],
    headline: ["costValue", "retailValue", "potential", "onHand"],
    filters: ["branch", "status"],
    chart: {
      type: "bar",
      label: "Top 10 items by value at cost",
      limit: 10,
      series: [{ measure: "costValue", label: "Value at cost", color: "var(--color-chart-6)" }],
    },
    sort: { key: "costValue", dir: "desc" },
    progressBar: "costValue",
  },
  {
    id: "stock-movement",
    title: "Stock movement ledger",
    purpose: "Every receipt, sale, adjustment and transfer — the audit trail behind a count.",
    group: "inventory",
    source: "stockMovements",
    dateField: "date",
    dimensions: [
      { key: "day", label: "Day", field: "date", format: "date" },
      { key: "type", label: "Movement type", field: "type" },
      { key: "product", label: "Product", field: "productName" },
      { key: "branch", label: "Branch", field: "branchName" },
    ],
    measures: [
      { kind: "count", key: "entries", label: "Entries", format: "number" },
      { kind: "sum", key: "quantity", label: "Net quantity", format: "quantity", field: "quantity" },
      { kind: "sum", key: "quantityIn", label: "Quantity in", format: "quantity", field: "quantityIn" },
      { kind: "sum", key: "quantityOut", label: "Quantity out", format: "quantity", field: "quantityOut" },
    ],
    headline: ["entries", "quantityIn", "quantityOut"],
    filters: ["branch"],
    chart: {
      type: "bar",
      label: "Quantity in vs out by movement type",
      series: [
        { measure: "quantityIn", label: "In", color: "var(--color-chart-3)" },
        { measure: "quantityOut", label: "Out", color: "var(--color-chart-5)" },
      ],
    },
    sort: { key: "entries", dir: "desc" },
  },
  {
    id: "low-stock",
    title: "Low stock and reorder",
    purpose: "Items at or below reorder point, with the quantity to buy and its cost.",
    group: "inventory",
    source: "stockLevels",
    dimensions: [
      { key: "product", label: "Product", field: "productName" },
      { key: "branch", label: "Branch", field: "branchName" },
      { key: "status", label: "Stock status", field: "status" },
    ],
    measures: [
      { kind: "sum", key: "onHand", label: "On hand", format: "quantity", field: "onHand" },
      { kind: "sum", key: "reorderPoint", label: "Reorder point", format: "quantity", field: "reorderPoint" },
      { kind: "sum", key: "incoming", label: "Incoming", format: "quantity", field: "incoming" },
      { kind: "sum", key: "toOrder", label: "Suggested order", format: "quantity", field: "toOrder" },
      { kind: "sum", key: "orderCost", label: "Order cost", format: "currency", field: "orderCost" },
    ],
    headline: ["toOrder", "orderCost"],
    filters: ["branch"],
    chart: {
      type: "bar",
      label: "Suggested order quantity",
      series: [{ measure: "toOrder", label: "Units to order", color: "var(--color-chart-5)" }],
    },
    sort: { key: "onHand", dir: "asc" },
    progressBar: "toOrder",
  },
];

const purchasing: ReportDefinition[] = [
  {
    id: "supplier-spend",
    title: "Supplier spend",
    purpose: "What you bought from each supplier and how much of it is still unpaid.",
    group: "purchasing",
    source: "purchaseOrders",
    dateField: "date",
    dimensions: [
      { key: "supplier", label: "Supplier", field: "supplierName" },
      { key: "status", label: "Order status", field: "status" },
      { key: "branch", label: "Branch", field: "branchName" },
    ],
    measures: [
      { kind: "count", key: "orders", label: "Orders", format: "number" },
      { kind: "sum", key: "lines", label: "Order lines", format: "number", field: "lines" },
      { kind: "sum", key: "value", label: "Order value", format: "currency", field: "total" },
      { kind: "avg", key: "avgOrder", label: "Avg. order", format: "currency", field: "total" },
      {
        kind: "count",
        key: "open",
        label: "Not received",
        format: "number",
        when: { field: "status", equals: "sent" },
      },
    ],
    headline: ["value", "orders", "avgOrder", "open"],
    filters: ["branch"],
    chart: {
      type: "bar",
      label: "Order value by supplier",
      series: [{ measure: "value", label: "Order value", color: "var(--color-chart-2)" }],
    },
    sort: { key: "value", dir: "desc" },
    progressBar: "value",
  },
  {
    id: "payables-aging",
    title: "Payables aging",
    purpose: "Supplier bills split into current, 1-30, 31-60 and 60+ days overdue.",
    group: "purchasing",
    source: "supplierBills",
    dimensions: [
      { key: "supplier", label: "Supplier", field: "supplierName" },
      { key: "bucket", label: "Age bucket", field: "bucket" },
      { key: "status", label: "Bill status", field: "status" },
    ],
    measures: [
      { kind: "count", key: "bills", label: "Bills", format: "number" },
      { kind: "sum", key: "total", label: "Billed", format: "currency", field: "total" },
      { kind: "sum", key: "paid", label: "Paid", format: "currency", field: "paid" },
      { kind: "sum", key: "outstanding", label: "Outstanding", format: "currency", field: "outstanding" },
      { kind: "share", key: "share", label: "% of payables", format: "percent", of: "outstanding", decimals: 1 },
    ],
    headline: ["outstanding", "bills", "total", "paid"],
    chart: {
      type: "bar",
      label: "Outstanding by age bucket",
      series: [{ measure: "outstanding", label: "Outstanding", color: "var(--color-chart-5)" }],
    },
    sort: { key: "outstanding", dir: "desc" },
    progressBar: "outstanding",
  },
];

const finance: ReportDefinition[] = [
  {
    id: "profit-loss",
    title: "Profit and loss",
    purpose: "Revenue, cost of sales and operating expenses by month, with margin on every line.",
    group: "finance",
    source: "profitLoss",
    dateField: "month",
    dimensions: [
      { key: "month", label: "Month", field: "month", format: "date" },
      { key: "item", label: "Statement line", field: "item" },
      { key: "category", label: "Category", field: "category" },
    ],
    measures: [
      { kind: "sum", key: "amount", label: "Amount", format: "currency", field: "amount" },
      { kind: "share", key: "share", label: "% of revenue", format: "percent", of: "amount", decimals: 1 },
    ],
    headline: ["amount"],
    filters: ["branch"],
    chart: {
      type: "bar",
      label: "Statement lines",
      series: [{ measure: "amount", label: "Amount", color: "var(--color-chart-1)" }],
    },
    sort: { key: "amount", dir: "desc" },
  },
  {
    id: "tax-summary",
    title: "VAT summary",
    purpose: "Output VAT collected by period, split between standard-rated and zero-rated sales.",
    group: "finance",
    source: "saleLines",
    dateField: "date",
    dimensions: [
      { key: "month", label: "Month", field: "month", format: "date" },
      { key: "week", label: "Week", field: "week", format: "date" },
      { key: "rating", label: "Rating", field: "rating" },
    ],
    measures: [
      { kind: "sum", key: "net", label: "Net sales", format: "currency", field: "net" },
      { kind: "sum", key: "tax", label: "VAT collected", format: "currency", field: "tax" },
      { kind: "ratio", key: "effective", label: "Effective rate", format: "percent", numerator: "tax", denominator: "net", scale: 100, decimals: 2 },
    ],
    headline: ["tax", "net", "effective"],
    filters: ["branch"],
    chart: {
      type: "bar",
      label: "VAT collected by period",
      series: [{ measure: "tax", label: "VAT", color: "var(--color-chart-4)" }],
    },
    sort: { key: "__dimension", dir: "asc" },
    progressBar: "tax",
  },
  {
    id: "expenses-by-category",
    title: "Expenses by category",
    purpose: "Operating spend by category and month, including which account paid for it.",
    group: "finance",
    source: "expenses",
    dateField: "date",
    dimensions: [
      { key: "category", label: "Category", field: "categoryName" },
      { key: "month", label: "Month", field: "month", format: "date" },
      { key: "paidFrom", label: "Paid from", field: "paidFrom" },
    ],
    measures: [
      { kind: "count", key: "entries", label: "Entries", format: "number" },
      { kind: "sum", key: "amount", label: "Spend", format: "currency", field: "amount" },
      { kind: "avg", key: "avgEntry", label: "Avg. entry", format: "currency", field: "amount" },
      { kind: "share", key: "share", label: "% of spend", format: "percent", of: "amount", decimals: 1 },
    ],
    headline: ["amount", "entries", "avgEntry"],
    chart: {
      type: "pie",
      label: "Spend by category",
      series: [{ measure: "amount", label: "Spend", color: "var(--color-chart-2)" }],
    },
    sort: { key: "amount", dir: "desc" },
    progressBar: "amount",
  },
  {
    id: "receivables-aging",
    title: "Customer receivables",
    purpose: "Who owes money, how much, and how close each customer is to their credit limit.",
    group: "finance",
    source: "customers",
    dimensions: [
      { key: "customer", label: "Customer", field: "name" },
      { key: "group", label: "Customer group", field: "groupName" },
      { key: "bucket", label: "Risk bucket", field: "bucket" },
    ],
    measures: [
      { kind: "sum", key: "due", label: "Owed", format: "currency", field: "due" },
      { kind: "sum", key: "limit", label: "Credit limit", format: "currency", field: "creditLimit" },
      { kind: "ratio", key: "usage", label: "Limit used", format: "percent", numerator: "due", denominator: "limit", scale: 100, decimals: 1 },
      // "Lifetime spend" and "Visits" were here, and both were columns of the demo row. The
      // register holds `due` and `credit_limit` and nothing else per customer: the two figures
      // would mean summing a customer's whole sales history inside a request, which is the one
      // read the scale rules refuse. They return when a rollup holds them.
    ],
    headline: ["due", "limit"],
    chart: {
      type: "bar",
      label: "Amount owed by customer",
      limit: 10,
      series: [{ measure: "due", label: "Owed", color: "var(--color-chart-5)" }],
    },
    sort: { key: "due", dir: "desc" },
    progressBar: "due",
  },
];

const staff: ReportDefinition[] = [
  {
    id: "daily-till",
    title: "Daily till report",
    purpose: "Float, cash sales and expected drawer per register — what to verify at close.",
    group: "staff",
    source: "registers",
    dimensions: [
      { key: "register", label: "Register", field: "registerLabel" },
      { key: "openedBy", label: "Opened by", field: "openedBy" },
      { key: "branch", label: "Branch", field: "branchName" },
      { key: "status", label: "Session", field: "status" },
    ],
    measures: [
      { kind: "sum", key: "float", label: "Opening float", format: "currency", field: "float" },
      { kind: "sum", key: "cashSales", label: "Cash sales", format: "currency", field: "cashSales" },
      { kind: "sum", key: "expected", label: "Expected in drawer", format: "currency", field: "expectedCash" },
      { kind: "difference", key: "overFloat", label: "Above float", format: "currency", numerator: "cashSales", denominator: "float" },
    ],
    headline: ["cashSales", "expected", "float"],
    filters: ["branch", "status"],
    chart: {
      type: "bar",
      label: "Cash sales by register",
      series: [{ measure: "cashSales", label: "Cash sales", color: "var(--color-chart-3)" }],
    },
    sort: { key: "cashSales", dir: "desc" },
    progressBar: "cashSales",
  },
  {
    id: "attendance-summary",
    title: "Attendance summary",
    purpose: "On-time, late and absent counts per person over the selected period.",
    group: "staff",
    source: "attendance",
    dateField: "date",
    dimensions: [
      { key: "staff", label: "Staff member", field: "staffName" },
      { key: "status", label: "Status", field: "status" },
      { key: "day", label: "Day", field: "date", format: "date" },
    ],
    measures: [
      { kind: "count", key: "days", label: "Shifts", format: "number" },
      { kind: "count", key: "onTime", label: "On time", format: "number", when: { field: "status", equals: "on_time" } },
      { kind: "count", key: "late", label: "Late", format: "number", when: { field: "status", equals: "late" } },
      { kind: "count", key: "absent", label: "Absent", format: "number", when: { field: "status", equals: "absent" } },
      { kind: "sum", key: "hours", label: "Hours logged", format: "decimal", field: "workedHours", decimals: 1 },
    ],
    headline: ["days", "onTime", "late", "absent", "hours"],
    chart: {
      type: "bar",
      label: "Shifts per person",
      series: [
        { measure: "onTime", label: "On time", color: "var(--color-chart-3)" },
        { measure: "late", label: "Late", color: "var(--color-chart-4)" },
        { measure: "absent", label: "Absent", color: "var(--color-chart-5)" },
      ],
    },
    sort: { key: "days", dir: "desc" },
  },
];

export const reports: ReportDefinition[] = [
  ...sales,
  ...inventory,
  ...purchasing,
  ...finance,
  ...staff,
];

export const reportIds = reports.map((report) => report.id);

export function findReport(id: string): ReportDefinition | undefined {
  return reports.find((report) => report.id === id);
}

export function reportsInGroup(group: ReportGroupKey) {
  return reports.filter((report) => report.group === group);
}
