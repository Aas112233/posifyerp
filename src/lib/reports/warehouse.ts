import { branches, customers, products, registers, staff } from "@/lib/data/mock";
import { HISTORY_ANCHOR_ISO, dailyHistory } from "@/lib/data/dashboard-analytics";

// ---------------------------------------------------------------------------
// Reporting warehouse (server only)
//
// The UI ships a 30-row `sales` fixture: fine for a table, useless for
// reporting, because it has no line items — revenue by product, category, tax
// or cashier cannot be derived from it.
//
// This module provides that missing layer: one immutable fact row per sale
// line, shaped like the join the real backend will serve
// (db/schema.sql → sales ⋈ sale_items ⋈ sale_payments). Swapping the fixture
// generator for SQL later changes only this file; every report keeps working.
//
// Rules
//   • Deterministic — fixed anchor date plus a seeded PRNG, no `Date.now()`.
//     The same request always returns the same numbers.
//   • Reconciled — daily net revenue per branch equals the same day in
//     `dashboard-analytics`, so a report and the dashboard cannot disagree.
//   • `net` excludes VAT; tax is carried per line (15%, staples zero-rated).
// ---------------------------------------------------------------------------

export type SaleLineFact = {
  date: string;
  week: string;
  month: string;
  hour: number;
  weekday: number;
  receiptNo: string;
  branchId: string;
  branchName: string;
  registerId: string;
  registerName: string;
  staffId: string;
  staffName: string;
  customerId: string;
  customerName: string;
  isWalkIn: boolean;
  channel: "in-store" | "back-office";
  method: string;
  status: "completed" | "returned" | "due";
  productId: string;
  sku: string;
  productName: string;
  categoryId: string;
  categoryName: string;
  quantity: number;
  unitPrice: number;
  unitCost: number;
  gross: number;
  discount: number;
  net: number;
  tax: number;
  taxRate: number;
  cost: number;
};

export type ExpenseFact = {
  date: string;
  week: string;
  month: string;
  weekday: number;
  categoryName: string;
  description: string;
  amount: number;
  paidFrom: string;
  staffName: string;
};

export type Warehouse = {
  anchor: string;
  from: string;
  to: string;
  days: number;
  sales: SaleLineFact[];
  expenses: ExpenseFact[];
};

const DAY_MS = 86_400_000;
const ANCHOR = new Date(`${HISTORY_ANCHOR_ISO}T00:00:00.000Z`);
const VAT_RATE = 0.15;

/** Basic food staples are zero-rated; everything else carries VAT. */
const STAPLE_PATTERN =
  /\b(rice|flour|oil|sugar|salt|onion|potato|tomato|teff|pasta|semit|bread|kebood|lentil|bean|spaghetti|macaroni|cabbage|carrot)\b/i;

const PAYMENTS = [
  { method: "Cash", weight: 0.36 },
  { method: "Card", weight: 0.33 },
  { method: "Mobile Money", weight: 0.19 },
  { method: "Bank transfer", weight: 0.08 },
  { method: "Store credit", weight: 0.04 },
];
const PAYMENT_TOTAL = PAYMENTS.reduce((sum, item) => sum + item.weight, 0);

const HOUR_WEIGHTS = [
  0.04, 0.03, 0.02, 0.02, 0.03, 0.06, 0.16, 0.38, 0.63, 0.86, 0.97, 0.92, 0.84, 0.76, 0.71, 0.79,
  0.91, 1.0, 0.93, 0.72, 0.47, 0.29, 0.17, 0.09,
];
const HOUR_TOTAL = HOUR_WEIGHTS.reduce((sum, value) => sum + value, 0);

/** Sell-through mix, mirroring the dashboard category split. */
const CATEGORY_WEIGHT = new Map<string, number>([
  ["Groceries", 0.3],
  ["Beverages", 0.26],
  ["Household", 0.22],
  ["Fish and Meat", 0.07],
  ["Baby Skincare", 0.05],
]);

/** Recurring cost plan per category. `day` is the day of month it posts. */
const EXPENSE_PLAN = [
  { category: "Rent", description: "Branch rent", monthly: 2400, jitter: 0, day: 1, recurring: true },
  { category: "Salaries", description: "Payroll", monthly: 4180, jitter: 0.02, day: 25, recurring: true },
  { category: "Utilities", description: "Electricity and water", monthly: 410, jitter: 0.25, day: 6, recurring: false },
  { category: "Transport", description: "Delivery fuel and maintenance", monthly: 430, jitter: 0.35, day: 10, recurring: false },
  { category: "Supplies", description: "Packaging and cleaning", monthly: 175, jitter: 0.4, day: 13, recurring: false },
  { category: "Marketing", description: "Promotions and signage", monthly: 320, jitter: 0.5, day: 17, recurring: false },
];

const PAID_FROM = ["Cash drawer", "Commercial Bank", "Mobile wallet"];

/** mulberry32 — small, fast, reproducible. */
function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state, state);
    t = (t + Math.imul(t, t >>> 15)) >>> 0;
    t = (t ^ (t + Math.imul(t, t >>> 7))) >>> 0;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Index of the bucket a uniform draw lands in. */
function weightedPick(weights: number[], total: number, random: () => number) {
  let target = random() * total;
  for (let index = 0; index < weights.length; index += 1) {
    target -= weights[index];
    if (target <= 0) return index;
  }
  return weights.length - 1;
}

function dayFromAnchor(offset: number) {
  return new Date(ANCHOR.getTime() - offset * DAY_MS).toISOString().slice(0, 10);
}

function weekdayOf(iso: string) {
  return new Date(`${iso}T00:00:00.000Z`).getUTCDay();
}

/** Monday-based week start, used by the "by week" grouping. */
function weekOf(iso: string) {
  const date = new Date(`${iso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

type BasketLine = { product: (typeof products)[number]; quantity: number; discountRate: number };
type TicketPlan = { net: number; lines: BasketLine[] };

/**
 * Splits a branch-day into tickets. `netTotal` is the day's net revenue before
 * VAT; refunds are modelled as negative tickets, so the tickets always sum back
 * to `netTotal`.
 */
function planTickets(count: number, netTotal: number, random: () => number): TicketPlan[] {
  const weights = Array.from({ length: count }, () => 0.3 + random() ** 2 * 2.4);
  const weightTotal = weights.reduce((sum, value) => sum + value, 0);

  const refundTotal = round2(Math.abs(netTotal) * 0.022);
  const positiveTotal = netTotal + refundTotal;

  const refundSlots = new Set<number>();
  const refundCount = Math.max(1, Math.round(count * 0.014));
  for (let index = 0; index < refundCount; index += 1) {
    refundSlots.add(Math.floor(random() * count));
  }

  return weights.map((weight, index) => ({
    net: refundSlots.has(index)
      ? -round2(refundTotal * (weight / weightTotal))
      : round2(positiveTotal * (weight / weightTotal)),
    lines: [],
  }));
}

function buildDay(
  branchIndex: number,
  dayIndex: number,
  day: { iso: string; sales: number; orders: number }
): SaleLineFact[] {
  const branch = branches[branchIndex];
  const random = rng(dayIndex * 7919 + branchIndex * 104729 + 13);
  const weekday = weekdayOf(day.iso);

  const branchStaff = staff.filter((member) => member.branchId === branch.id);
  const staffPool = branchStaff.length ? branchStaff : staff;
  const branchRegisters = registers.filter((register) => register.branchId === branch.id);
  const registerPool = branchRegisters.length ? branchRegisters : registers;

  const tickets = planTickets(Math.max(1, day.orders), day.sales, random);

  // Pass 1 — build the baskets at list price to size the day's price factor.
  const productWeights = products.map((product) => CATEGORY_WEIGHT.get(product.categoryName) ?? 0.04);
  const productTotal = productWeights.reduce((sum, value) => sum + value, 0);
  let listTotal = 0;

  for (const ticket of tickets) {
    const lineCount = 1 + Math.floor(random() * 5);
    for (let index = 0; index < lineCount; index += 1) {
      const product = products[weightedPick(productWeights, productTotal, random)];
      // Cheap items move in multiples, big-ticket items rarely more than three.
      const spread = product.price < 10 ? 6 : 3;
      const quantity = Math.max(1, Math.round(1 + random() * spread));
      const discountRate = random() < 0.14 ? 0.05 : 0;
      ticket.lines.push({ product, quantity, discountRate });
      listTotal += quantity * product.price * (1 - discountRate);
    }
  }

  // Pass 2 — one factor per branch-day maps list prices onto the target net.
  const magnitude = tickets.reduce((sum, ticket) => sum + Math.abs(ticket.net), 0);
  const factor = listTotal > 0 ? magnitude / listTotal : 1;
  const facts: SaleLineFact[] = [];

  tickets.forEach((ticket, ticketIndex) => {
    const isReturn = ticket.net < 0;
    const sign = isReturn ? -1 : 1;
    const status: SaleLineFact["status"] = isReturn ? "returned" : random() < 0.03 ? "due" : "completed";
    const staffMember = staffPool[Math.floor(random() * staffPool.length)] ?? staff[0];
    const register = registerPool[Math.floor(random() * registerPool.length)] ?? registers[0];
    const isWalkIn = random() > 0.42;
    const customer = isWalkIn
      ? { id: "walk-in", name: "Walk-in Customer" }
      : (customers[Math.floor(random() * customers.length)] ?? customers[0]);
    const method =
      status === "due"
        ? "Store credit"
        : PAYMENTS[weightedPick(PAYMENTS.map((item) => item.weight), PAYMENT_TOTAL, random)].method;
    const hour = weightedPick(HOUR_WEIGHTS, HOUR_TOTAL, random);
    const channel: SaleLineFact["channel"] = random() < 0.08 ? "back-office" : "in-store";

    for (const line of ticket.lines) {
      const taxRate = STAPLE_PATTERN.test(line.product.name) ? 0 : VAT_RATE;
      const net = round2(line.quantity * line.product.price * factor * (1 - line.discountRate));
      const discount = round2(net * (line.discountRate / (1 - line.discountRate)));

      facts.push({
        date: day.iso,
        week: weekOf(day.iso),
        month: day.iso.slice(0, 7),
        hour,
        weekday,
        receiptNo: `SAL-${day.iso.replaceAll("-", "")}-${branchIndex + 1}${String(ticketIndex + 1).padStart(4, "0")}`,
        branchId: branch.id,
        branchName: branch.name,
        registerId: register.id,
        registerName: register.name,
        staffId: staffMember.id,
        staffName: staffMember.name,
        customerId: customer.id,
        customerName: customer.name,
        isWalkIn,
        channel,
        method,
        status,
        productId: line.product.id,
        sku: line.product.sku,
        productName: line.product.name,
        categoryId: line.product.categoryId,
        categoryName: line.product.categoryName,
        quantity: sign * line.quantity,
        unitPrice: round2(line.product.price * factor),
        unitCost: round2(line.product.price > 0 ? line.product.cost * factor : line.product.cost),
        gross: sign * round2(net + discount),
        discount: sign * discount,
        net: sign * net,
        tax: sign * round2(net * taxRate),
        taxRate,
        cost: sign * round2(line.quantity * line.product.cost * factor),
      });
    }
  });

  // Reconciliation — force the day's net to the dashboard figure, to the cent.
  const drift = round2(day.sales - facts.reduce((sum, fact) => sum + fact.net, 0));
  if (facts.length > 0 && Math.abs(drift) >= 0.01) {
    const anchorLine = facts.reduce((best, fact) => (Math.abs(fact.net) > Math.abs(best.net) ? fact : best), facts[0]);
    anchorLine.net = round2(anchorLine.net + drift);
    anchorLine.gross = round2(anchorLine.gross + drift);
    anchorLine.tax = round2(anchorLine.net * anchorLine.taxRate);
  }

  return facts;
}

function buildExpenses(days: number): ExpenseFact[] {
  const random = rng(4242);
  const out: ExpenseFact[] = [];

  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = dayFromAnchor(offset);
    const dayOfMonth = Number(date.slice(8, 10));

    for (const plan of EXPENSE_PLAN) {
      const postings = plan.recurring ? [plan.day] : [plan.day, plan.day + 14];
      if (!postings.includes(dayOfMonth)) continue;

      const monthly = plan.monthly * (1 + (plan.jitter ? (random() - 0.5) * plan.jitter : 0));
      const pieces = plan.recurring ? 1 : 2;
      for (let piece = 0; piece < pieces; piece += 1) {
        out.push({
          date,
          week: weekOf(date),
          month: date.slice(0, 7),
          weekday: weekdayOf(date),
          categoryName: plan.category,
          description: plan.description,
          amount: round2((monthly / pieces) * (plan.recurring ? 1 : 0.85 + random() * 0.3)),
          paidFrom: plan.recurring ? "Commercial Bank" : PAID_FROM[Math.floor(random() * PAID_FROM.length)],
          staffName: plan.recurring ? "Demo Manager" : staff[Math.floor(random() * staff.length)].name,
        });
      }
    }
  }

  return out;
}

let cached: Warehouse | null = null;

/** Built once per server process, then reused by every report request. */
export function getWarehouse(): Warehouse {
  if (cached) return cached;

  const history = dailyHistory("all");
  const sales: SaleLineFact[] = [];

  branches.forEach((branch, branchIndex) => {
    for (const day of dailyHistory(branch.id)) {
      sales.push(...buildDay(branchIndex, history.findIndex((item) => item.iso === day.iso), day));
    }
  });

  cached = {
    anchor: HISTORY_ANCHOR_ISO,
    from: history[0]?.iso ?? HISTORY_ANCHOR_ISO,
    to: HISTORY_ANCHOR_ISO,
    days: history.length,
    sales,
    expenses: buildExpenses(history.length),
  };

  return cached;
}
