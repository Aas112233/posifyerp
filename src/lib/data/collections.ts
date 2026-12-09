"use client";

// Reactive collections for every form in the app. Seeded from the mock data.
// When the backend lands, each store's add() becomes create API + refetch.

import { createCollection } from "@/lib/data/store";
import {
  products,
  customers,
  suppliers,
  expenses,
  categories,
  brands,
  units,
  vatTypes,
  priceChannels,
  branches,
  paymentTypes,
  stockItems,
  stockMovements,
  purchaseOrders,
  supplierBills,
  registers,
  sales,
  staff,
  roles,
  leaveRequests,
  attendance,
} from "@/lib/data/mock";
import type {
  OptionTemplateRow,
  JournalEntryRow,
  AccountRow,
  CashAccountRow,
  OwnerLoanRow,
  FixedAssetRow,
  BankLineRow,
  PeriodRow,
  CustomerGroupRow,
  SegmentRow,
  FollowUpRow,
  CampaignRow,
  TemplateRow,
  CouponRow,
  PromotionRow,
  JobOpeningRow,
  ClaimRow,
  PayRunRow,
  SupplierPaymentRow,
  PurchaseInvoice,
  Sale,
  CustomerReceiptRow,
  RecipeRow,
  ProductionOrder,
  StockMovement,
  StockTransfer,
} from "@/types";

// ---- Catalog ----
export const productsStore = createCollection(products);
export const categoriesStore = createCollection(categories);
export const brandsStore = createCollection(brands);
export const unitsStore = createCollection(units);
// The app-wide VAT master: one row per type, read by every tax picker.
export const vatTypesStore = createCollection(vatTypes);
// The price-channel master: which list prices exist. Products store a row per
// channel they are priced in, customers store the one channel they buy at, and
// lib/data/pricing.ts is the only place that turns the two into a price.
export const priceChannelsStore = createCollection(priceChannels);

export const optionTemplatesStore = createCollection<OptionTemplateRow>([
  { id: "t-1", name: "Size", options: ["S", "M", "L", "XL"], products: 12 },
  { id: "t-2", name: "Color", options: ["Black", "White", "Blue"], products: 8 },
  { id: "t-3", name: "Storage", options: ["64GB", "128GB", "256GB"], products: 4 },
]);

// ---- People ----
export const customersStore = createCollection(customers);
export const suppliersStore = createCollection(suppliers);
export const staffStore = createCollection(staff);
export const rolesStore = createCollection(roles);
export const customerGroupsStore = createCollection<CustomerGroupRow>(
  Array.from(new Set(customers.map((c) => c.groupName))).map((g) => ({
    id: `g-${g}`,
    groupName: g,
    count: customers.filter((c) => c.groupName === g).length,
    limit: 5000,
  }))
);
export const segmentsStore = createCollection<SegmentRow>([
  { id: "s-1", name: "Frequent buyers", rule: "≥ 30 visits in last 90 days", count: 14 },
  { id: "s-2", name: "High value", rule: "Total spent ≥ 10,000", count: 6 },
  { id: "s-3", name: "Has due balance", rule: "Due > 0", count: 5 },
  { id: "s-4", name: "Dormant", rule: "No visits in last 60 days", count: 3 },
]);
export const followUpsStore = createCollection<FollowUpRow>(
  customers
    .filter((c) => c.due > 0)
    .map((c) => ({ id: `fu-${c.id}`, name: c.name, note: "Call to remind about payment", due: new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 10), status: "pending" }))
);

// ---- Sales ----
export const salesStore = createCollection(sales);
export const quotationsStore = createCollection<Sale>(sales.slice(0, 8));
export const returnsStore = createCollection<Sale>(sales.filter((s) => s.status === "returned" || s.status === "part_returned" || s.status === "completed").slice(0, 10));
export const registersStore = createCollection(registers);

// ---- Inventory ----
export const branchesStore = createCollection(branches);
export const stockStore = createCollection(stockItems);
export const adjustmentsStore = createCollection(stockMovements.filter((m) => m.type === "adjustment"));

/**
 * Transfers as documents: one row per movement reference, its legs collected
 * into a line table. The ledger keeps recording per-line transfer_out/in
 * movements (stock_movements); this store is the header the screen shows
 * (stock_transfers + stock_transfer_lines in schema.sql).
 */
export const transfersStore = createCollection<StockTransfer>(
  (() => {
    const byRef = new Map<string, StockMovement[]>();
    for (const m of stockMovements) {
      if (m.type !== "transfer_in" && m.type !== "transfer_out") continue;
      byRef.set(m.reference, [...(byRef.get(m.reference) ?? []), m]);
    }
    return [...byRef.entries()].map(([ref, legs]) => {
      const out = legs.find((l) => l.type === "transfer_out") ?? legs[0];
      const inLeg = legs.find((l) => l.type === "transfer_in") ?? legs[0];
      const arrow = String(out.branchName).split(" → ");
      return {
        id: `tr-${ref}`,
        reference: ref,
        at: out.at,
        fromBranchId: branches.find((b) => b.name === (arrow[1] ? arrow[0] : out.branchName))?.id ?? "",
        fromBranchName: arrow[1] ? arrow[0] : out.branchName,
        toBranchId: branches.find((b) => b.name === (arrow[1] ? arrow[1] : inLeg.branchName))?.id ?? "",
        toBranchName: arrow[1] ? arrow[1] : inLeg.branchName,
        status: "received" as const,
        staffName: out.staffName,
        lines: legs.map((l) => ({
          productId: l.sku, // seeds carry no product ids; sku is the only key that survives
          productName: l.productName,
          sku: l.sku,
          quantity: Math.abs(l.quantity),
        })),
      };
    });
  })(),
);
export const countsStore = createCollection(stockItems.slice(0, 8));
export const openingStore = createCollection(stockItems);
export const movementsStore = createCollection(stockMovements);

// ---- Purchases ----
export const purchaseOrdersStore = createCollection(purchaseOrders);

/**
 * Seeded invoices predate item capture; the return forms need lines, so give
 * each seed invoice a deterministic breakdown whose value equals the invoice
 * subtotal. Same inputs every load — the demo never shifts under the user.
 */
function seedInvoiceItems(po: (typeof purchaseOrders)[number], n: number) {
  const pool = products.filter((p) => p.purchasable !== false);
  if (pool.length === 0) return [];
  const picks = [pool[n % pool.length], pool[(n + 4) % pool.length], pool[(n + 9) % pool.length]];
  const qtys = [4 + (n % 6), 2 + (n % 5), 1 + (n % 3)];
  const lines = picks.map((p, k) => ({
    productId: p.id,
    productName: p.name,
    quantity: qtys[k],
    unitCost: p.cost,
  }));
  const sum = lines.reduce((s, l) => s + l.quantity * l.unitCost, 0);
  const target = po.subtotal ?? po.total;
  if (sum > 0 && target > 0) {
    const factor = target / sum;
    for (const l of lines) l.unitCost = Math.round(l.unitCost * factor * 100) / 100;
  }
  return lines;
}

export const purchaseInvoicesStore = createCollection<PurchaseInvoice>(
  purchaseOrders
    .filter((p) => p.status === "received" || p.status === "partially_received")
    .map((p, i) => ({
      id: p.id,
      invoiceNo: `PINV-2026-${String(1010 + i).padStart(4, "0")}`,
      poNo: p.orderNo,
      supplierName: p.supplierName,
      supplierId: suppliers.find((s) => s.name === p.supplierName)?.id,
      branchName: p.branchName,
      branchId: branches.find((b) => b.name === p.branchName)?.id,
      items: seedInvoiceItems(p, i),
      at: p.expectedAt || p.at,
      dueAt: p.dueAt,
      lines: p.lines,
      total: p.total,
      subtotal: p.subtotal,
      discount: p.discount,
      taxRate: p.taxRate,
      tax: p.tax,
      // The type travels with the numbers it produced.
      vatTypeId: p.vatTypeId,
      vatType: p.vatType,
      freight: p.freight,
      paid: 0,
      status: "open" as const,
      notes: p.notes,
    })),
);
export const supplierBillsStore = createCollection(supplierBills);
export const supplierPaymentsStore = createCollection<SupplierPaymentRow>(
  supplierBills
    .filter((b) => b.paid > 0)
    .map((b) => ({ id: `sp-${b.id}`, billNo: b.billNo, supplierName: b.supplierName, amount: b.paid, method: "Bank transfer", paidAt: b.at }))
);
export const purchaseReturnsStore = createCollection(purchaseOrders.slice(0, 6));

// ---- Production ----
function seedRecipe(
  id: string,
  productId: string,
  yieldQuantity: number,
  components: { productId: string; quantity: number }[],
): RecipeRow {
  const finished = products.find((p) => p.id === productId)!;
  const lines = components.map((c) => {
    const material = products.find((p) => p.id === c.productId);
    return {
      ...c,
      productName: material?.name ?? "",
      unitName: material?.unitName ?? "",
    };
  });
  const batchCost = lines.reduce(
    (sum, c) => sum + c.quantity * (products.find((p) => p.id === c.productId)?.cost ?? 0),
    0,
  );
  return {
    id,
    productId,
    productName: finished.name,
    sku: finished.sku,
    unitName: finished.unitName,
    yieldQuantity,
    components: lines,
    cost: Math.round((batchCost / yieldQuantity) * 100) / 100,
    status: "active",
  };
}

export const recipesStore = createCollection<RecipeRow>([
  seedRecipe("rc-1", "p-8", 12, [
    { productId: "rm-1", quantity: 6 },
    { productId: "rm-2", quantity: 0.5 },
    { productId: "rm-5", quantity: 0.2 },
    { productId: "rm-4", quantity: 1 },
  ]),
  seedRecipe("rc-2", "p-6", 10, [
    { productId: "rm-2", quantity: 4 },
    { productId: "rm-3", quantity: 3 },
    { productId: "rm-5", quantity: 0.1 },
  ]),
  seedRecipe("rc-3", "p-17", 24, [{ productId: "rm-3", quantity: 18 }]),
]);

function seedOrder(
  n: number,
  productId: string,
  quantity: number,
  wastage: number,
  fromBranchId: string,
  toBranchId: string,
  status: ProductionOrder["status"],
  daysAgo: number,
): ProductionOrder {
  const p = products.find((x) => x.id === productId)!;
  const recipe = recipesStore.get().find((r) => r.productId === productId);
  const from = branches.find((b) => b.id === fromBranchId)!;
  const to = branches.find((b) => b.id === toBranchId)!;
  return {
    id: `mo-${n}`,
    reference: `MO-${1000 + n}`,
    at: new Date(Date.now() - daysAgo * 86400_000).toISOString(),
    productId,
    productName: p.name,
    sku: p.sku,
    unitName: p.unitName,
    quantity,
    wastage,
    fromBranchId,
    fromBranchName: from.name,
    toBranchId,
    toBranchName: to.name,
    cost: Math.round((recipe?.cost ?? p.cost) * (quantity + wastage) * 100) / 100,
    status,
    staffName: "Demo Owner",
  };
}

export const productionOrdersStore = createCollection<ProductionOrder>([
  seedOrder(1, "p-8", 24, 2, "br-1", "br-1", "completed", 2),
  seedOrder(2, "p-6", 10, 0, "br-1", "br-1", "completed", 1),
  seedOrder(3, "p-8", 36, 3, "br-1", "br-2", "in_progress", 0),
  seedOrder(4, "p-17", 48, 1, "br-1", "br-1", "draft", 0),
  seedOrder(5, "p-6", 10, 0, "br-2", "br-2", "cancelled", 3),
]);

// ---- Accounting ----
export const expensesStore = createCollection(expenses);
export const journalEntriesStore = createCollection<JournalEntryRow>([
  { id: "j-1", date: "Dec 8", entry: "Daily sales posting", debit: "1000 · Cash drawer", credit: "4000 · Sales revenue", amount: 918.36, status: "recorded" },
  { id: "j-2", date: "Dec 8", entry: "Cost of goods sold", debit: "5000 · Cost of sales", credit: "1200 · Inventory", amount: 2458.69, status: "recorded" },
  { id: "j-3", date: "Dec 7", entry: "Utility payment", debit: "6100 · Utilities", credit: "1001 · Bank account", amount: 180.4, status: "recorded" },
  { id: "j-4", date: "Dec 7", entry: "Supplier bill received", debit: "2100 · Accounts payable", credit: "1200 · Inventory", amount: 600000, status: "pending" },
]);
export const accountsStore = createCollection<AccountRow>([
  { id: "a-1", code: "1000", name: "Cash drawer", type: "Asset", balance: 135308.66 },
  { id: "a-2", code: "1001", name: "Bank account", type: "Asset", balance: -48412.71 },
  { id: "a-3", code: "1200", name: "Inventory", type: "Asset", balance: 88450.2 },
  { id: "a-4", code: "2100", name: "Accounts payable", type: "Liability", balance: 614900 },
  { id: "a-5", code: "4000", name: "Sales revenue", type: "Income", balance: 3705.51 },
  { id: "a-6", code: "5000", name: "Cost of sales", type: "Expense", balance: 2458.69 },
  { id: "a-7", code: "6100", name: "Utilities", type: "Expense", balance: 180.4 },
]);
export const cashAccountsStore = createCollection<CashAccountRow>([
  { id: "cb-1", account: "Main cash drawer", kind: "Cash", balance: 135308.66 },
  { id: "cb-2", account: "Commercial Bank", kind: "Bank", balance: -48412.71 },
  { id: "cb-3", account: "Mobile wallet", kind: "Wallet", balance: 3250.4 },
  { id: "cb-4", account: "In transit to bank", kind: "Transit", balance: -100 },
]);
// Tender types. Records store the name, so this is the list every "how was this
// paid?" picker in the app draws from.
export const paymentTypesStore = createCollection(paymentTypes);
export const ownerLoansStore = createCollection<OwnerLoanRow>([
  { id: "ol-1", date: "2026-01-15", kind: "Owner put money in", amount: 50000, note: "Initial capital" },
  { id: "ol-2", date: "2026-06-02", kind: "Owner took money out", amount: 12000, note: "Quarterly drawing" },
  { id: "ol-3", date: "2026-09-20", kind: "Owner loan", amount: 8000, note: "Repayable on demand" },
]);
export const fixedAssetsStore = createCollection<FixedAssetRow>([
  { id: "fa-1", name: "Delivery van", category: "Vehicles", purchaseDate: "2025-03-10", cost: 32000, depreciation: "20% / year", value: 25600 },
  { id: "fa-2", name: "POS terminals ×3", category: "Equipment", purchaseDate: "2025-05-01", cost: 4500, depreciation: "25% / year", value: 3375 },
  { id: "fa-3", name: "Shop shelving", category: "Fixtures", purchaseDate: "2025-01-20", cost: 6200, depreciation: "15% / year", value: 5270 },
]);
export const bankLinesStore = createCollection<BankLineRow>([
  { id: "bk-1", date: "Dec 6", description: "Deposit #4471", bank: 8430.5, book: 8430.5, status: "approved" },
  { id: "bk-2", date: "Dec 5", description: "Card settlement", bank: 12480.25, book: 12480.25, status: "approved" },
  { id: "bk-3", date: "Dec 4", description: "Bank charge", bank: -25, book: 0, status: "pending" },
]);
export const customerReceiptsStore = createCollection<CustomerReceiptRow>([
  { id: "r-1", ref: "RCP-0031", date: "Dec 8", customer: "Amara Alemu", method: "Cash", amount: 200, status: "paid" },
  { id: "r-2", ref: "RCP-0030", date: "Dec 7", customer: "Bekele Haile", method: "Bank transfer", amount: 6354, status: "paid" },
  { id: "r-3", ref: "RCP-0029", date: "Dec 6", customer: "Chaltu Kebede", method: "Mobile money", amount: 480.5, status: "paid" },
  { id: "r-4", ref: "RCP-0028", date: "Dec 6", customer: "Desta Gebre", method: "Cash", amount: 1200, status: "pending" },
]);
export const periodsStore = createCollection<PeriodRow>([
  { id: "p-1", period: "December 2026", from: "2026-12-01", to: "2026-12-31", status: "pending" },
  { id: "p-2", period: "November 2026", from: "2026-11-01", to: "2026-11-30", status: "open" },
  { id: "p-3", period: "October 2026", from: "2026-10-01", to: "2026-10-31", status: "approved" },
  { id: "p-4", period: "September 2026", from: "2026-09-01", to: "2026-09-30", status: "approved" },
]);

// ---- HR ----
export const leaveStore = createCollection(leaveRequests);
export const attendanceStore = createCollection(attendance);
export const claimsStore = createCollection<ClaimRow>([
  { id: "cl-1", who: "Demo Cashier", title: "Delivery fuel reimbursement", amount: 45, date: "Dec 7", status: "pending" },
  { id: "cl-2", who: "Demo Manager", title: "Office supplies", amount: 86.4, date: "Dec 5", status: "approved" },
  { id: "cl-3", who: "Sara Tesfaye", title: "Customer lunch", amount: 120, date: "Dec 2", status: "declined" },
]);
export const jobOpeningsStore = createCollection<JobOpeningRow>([
  { id: "jo-1", title: "Cashier (weekend)", branch: "Mall", applicants: 6, status: "open" },
  { id: "jo-2", title: "Stock Keeper", branch: "Main Branch", applicants: 3, status: "open" },
  { id: "jo-3", title: "Store Manager", branch: "Main Branch", applicants: 11, status: "closed" },
]);
export const payRunsStore = createCollection<PayRunRow>([
  { id: "pr-1", period: "December 2026", from: "2026-11-26", to: "2026-12-25", state: "draft", total: 490, staffCount: 4 },
]);

// ---- Marketing ----
export const campaignsStore = createCollection<CampaignRow>([
  { id: "c-1", name: "December sale blast", channel: "SMS", audience: "All customers", sent: 240, opened: 158, status: "sent" },
  { id: "c-2", name: "New year greeting", channel: "WhatsApp", audience: "VIP", sent: 40, opened: 36, status: "draft" },
  { id: "c-3", name: "Loyalty points reminder", channel: "Email", audience: "Regular", sent: 120, opened: 64, status: "sent" },
]);
export const messageTemplatesStore = createCollection<TemplateRow>([
  { id: "tp-1", name: "Order receipt", channel: "SMS", body: "Thanks {{name}}! Your order {{ref}} totaled {{amount}}." },
  { id: "tp-2", name: "Payment reminder", channel: "WhatsApp", body: "Hi {{name}}, a friendly reminder about {{amount}} due." },
  { id: "tp-3", name: "Promotion blast", channel: "SMS", body: "{{name}}, enjoy {{percent}}% off this weekend!" },
]);
export const couponsStore = createCollection<CouponRow>([
  { id: "cp-1", code: "WELCOME10", type: "Percent", value: "10%", used: 32, limit: 100, status: "active" },
  { id: "cp-2", code: "FREESHIP", type: "Fixed", value: "5.00", used: 12, limit: 50, status: "active" },
  { id: "cp-3", code: "HOLIDAY25", type: "Percent", value: "25%", used: 50, limit: 50, status: "inactive" },
]);
export const promotionsStore = createCollection<PromotionRow>([
  { id: "pr-1", name: "Happy hour −15%", kind: "Time-based discount", when: "Daily 14:00–16:00", status: "active" },
  { id: "pr-2", name: "Buy 2 get 1 free", kind: "Bundle deal", when: "Bakery items", status: "active" },
  { id: "pr-3", name: "Weekend −10%", kind: "Category discount", when: "Beverages", status: "inactive" },
]);

// ---- Gift cards ----
// Moved out of this file to lib/data/gift-cards.ts, where a card's balance is
// the sum of its own ledger rather than a number a form typed in. Import
// `giftCardStore` and `balanceOf` from there; this file no longer owns them, so
// there is exactly one place a balance can come from.
