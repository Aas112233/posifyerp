import type {
  Branch,
  StaffMember,
  Role,
  Category,
  Brand,
  Unit,
  Product,
  StockItem,
  StockMovement,
  Customer,
  Supplier,
  Sale,
  PurchaseOrder,
  SupplierBill,
  Register,
  NotificationItem,
  Expense,
  PaymentTypeRow,
  AttendanceEntry,
  LeaveRequest,
  DashboardKpi,
  SalesPoint,
  BranchPerformance,
  CategorySlice,
  BusyHour,
  TopProduct,
  Transaction,
  LowStockRow,
  BillRow,
  FinancialSummary,
  VatType,
  PriceChannelRow,
} from "@/types";

// ---------------------------------------------------------------------------
// Mock data source. When the backend lands, replace these exports with API
// calls in `src/lib/api/*` — every component consumes this layer only.
// ---------------------------------------------------------------------------

export const branches: Branch[] = [
  { id: "br-1", name: "Main Branch", city: "Addis Ababa", isDefault: true },
  { id: "br-2", name: "Mall", city: "Addis Ababa" },
];

export const staff: StaffMember[] = [
  // Counter PINs are seeded as salted hashes, never the digits themselves, so a
  // member can open a till without the demo ever holding a plaintext PIN.
  // Demo codes: Owner 4321 · Manager 2580 · Cashier 1234 · Sara 2468.
  { id: "st-1", name: "Demo Owner", email: "owner@example.com", role: "Owner", branchId: "br-1", posUserId: "1001", status: "active", createdAt: "2025-01-12", posPinSalt: "pos-owner", posPinHash: "09d72a5d2ef379869969812aceab0626abfab0ca847d8ed5b195c36992598dcd" },
  { id: "st-2", name: "Demo Manager", email: "manager@example.com", role: "Store Manager", branchId: "br-1", posUserId: "1002", status: "active", createdAt: "2025-02-03", posPinSalt: "pos-manager", posPinHash: "a2611883377e664b974e056febb15b3903aaaba68ca80eea9fa94606a3c89ad3" },
  { id: "st-3", name: "Demo Cashier", email: "cashier@example.com", role: "Cashier", branchId: "br-1", posUserId: "1003", status: "active", createdAt: "2025-03-21", posPinSalt: "pos-cashier", posPinHash: "3c489b931cd9fdc30e1d51b5a36a6b51fde686de04fab60ad9a2556a61c5d79a" },
  { id: "st-4", name: "Sara Tesfaye", email: "sara@yourstore.com", role: "Administrator", branchId: "br-2", posUserId: "1004", status: "active", createdAt: "2025-05-14", posPinSalt: "pos-sara", posPinHash: "40920e52f813a9f670e37ca872e7b6a496e661600dc733861eec2e28607bb5a2" },
  // Invited members have no PIN until they are activated, so they cannot open a counter.
  { id: "st-5", name: "Yonas Bekele", email: "yonas@yourstore.com", role: "Stock Keeper", branchId: "br-2", status: "invited", createdAt: "2026-11-18" },
];

export const roles: Role[] = [
  { id: "ro-1", name: "Owner", description: "Full access to every module and setting.", staffCount: 1, permissions: ["*"] },
  { id: "ro-2", name: "Administrator", description: "Runs the store day to day, manages staff and approvals.", staffCount: 1, permissions: ["dashboard.view", "pos.access", "sales.*", "products.*", "inventory.*", "purchasing.*", "staff.view", "settings.pos"] },
  { id: "ro-3", name: "Store Manager", description: "Approves drawer counts, adjustments and stock requests.", staffCount: 1, permissions: ["dashboard.view", "pos.access", "sales.view", "inventory.approve", "purchasing.view", "reports.sales"] },
  { id: "ro-4", name: "Cashier", description: "Sells at the till, sees only their own shift and sales.", staffCount: 1, permissions: ["pos.access", "sales.view_own", "dashboard.till"] },
  { id: "ro-5", name: "Stock Keeper", description: "Receives goods, moves stock, counts shelves.", staffCount: 1, permissions: ["inventory.view", "inventory.adjust", "purchasing.view"] },
];

export const categories: Category[] = [
  { id: "ca-1", name: "Household", parentId: null, productCount: 24 },
  { id: "ca-2", name: "Fish and Meat", parentId: null, productCount: 12 },
  { id: "ca-3", name: "Beverages", parentId: null, productCount: 48 },
  { id: "ca-4", name: "Baby Skincare", parentId: null, productCount: 9 },
  { id: "ca-5", name: "Groceries", parentId: null, productCount: 86 },
  { id: "ca-6", name: "Bakery", parentId: null, productCount: 32 },
];

export const brands: Brand[] = [
  { id: "b-1", name: "ARM & HAMMER", productCount: 14 },
  { id: "b-2", name: "Alani Nu", productCount: 8 },
  { id: "b-3", name: "7 Brew", productCount: 6 },
  { id: "b-4", name: "Metro", productCount: 41 },
  { id: "b-5", name: "Unbranded", productCount: 22 },
];

export const units: Unit[] = [
  // Base units: stock is counted in these, so their fraction is 1.
  { id: "u-1", name: "Piece", abbreviation: "pc", isBase: true, fraction: 1 },
  { id: "u-2", name: "Kilogram", abbreviation: "kg", isBase: true, fraction: 1 },
  { id: "u-3", name: "Litre", abbreviation: "L", isBase: true, fraction: 1 },
  { id: "u-4", name: "Pack", abbreviation: "pk", isBase: true, fraction: 1 },
  // Fixed trade packs: the product form offers these fractions automatically.
  { id: "u-5", name: "Tray", abbreviation: "tr", fraction: 12 },
  { id: "u-6", name: "Carton", abbreviation: "ctn", fraction: 24 },
];

// The single VAT master the whole app picks from: sale documents offer the
// sale/both kinds, purchase documents the purchase/both kinds, and every rate
// is exactly what is written on this one row.
export const vatTypes: VatType[] = [
  { id: "vat-1", name: "Standard", rate: 15, kind: "both", note: "Default rate on most goods." },
  { id: "vat-2", name: "Reduced", rate: 5, kind: "both" },
  { id: "vat-3", name: "Zero-rated", rate: 0, kind: "both", note: "Taxed at 0% but still declared." },
  { id: "vat-4", name: "Exempt", rate: 0, kind: "both", note: "Outside the VAT system entirely." },
  { id: "vat-5", name: "Input standard", rate: 15, kind: "purchase", note: "Reclaimable VAT on purchases." },
];

// The price-channel master. RETAIL is the shelf — its per-product prices are what
// Product.price holds and what a customer with no channel pays. Every other row
// only overrides, and only for the customers assigned to it. EXPORT is archived on
// purpose: retired channels stop pricing but stay resolvable, because old sales
// still name them.
export const priceChannels: PriceChannelRow[] = [
  {
    id: "pc-1",
    code: "RETAIL",
    name: "Walk-in retail",
    note: "The base sale price. Anyone without a channel pays this.",
    isDefault: true,
    status: "active",
  },
  { id: "pc-2", code: "WHOLESALE", name: "Wholesale", note: "Trade buyers, priced per product.", status: "active" },
  { id: "pc-3", code: "VIP", name: "VIP list", note: "A small discount off the base sale price.", status: "active" },
  { id: "pc-4", code: "STAFF", name: "Staff purchase", note: "Employee price, on their own account.", status: "active" },
  {
    id: "pc-5",
    code: "EXPORT",
    name: "Export / FX",
    note: "Retired 2026. Kept so past sales still name the list they were sold at.",
    status: "archived",
  },
];

const productNames = [
  "ARM & HAMMER Carpet Odor Eliminator, Extra Strength, 30 oz",
  "Alani Nu Cotton Candy, 12 fl oz",
  "Beef Stew Meat, Family Pack, 1.75 - 2.25 lb Tray",
  "7 Brew Energy Ocean Breeze, Sugar Free, 12 fl oz",
  "ARM & HAMMER Baking Soda, 8 oz Box",
  "Kaju Katli Test",
  "Whole Milk, 1 Gallon",
  "Sourdough Bread, 24 oz Loaf",
  "Chicken Breast, Boneless, 2.5 lb Pack",
  "Sparkling Water Lemon Lime, 1 L",
  "Dish Soap, Fresh Scent, 750 ml",
  "Laundry Detergent, 2 kg",
  "Baby Shampoo, Gentle, 400 ml",
  "Basmati Rice, 5 kg Bag",
  "Pasta Penne, 500 g",
  "Tomato Paste, Canned 210 g",
  "Greek Yogurt, 150 g Cup",
  "Eggs, Large, 30 Tray",
  "Cheddar Cheese, 250 g",
  "Sunflower Oil, 1 L",
  "Green Tea, 25 Bag Box",
  "Arabica Coffee Beans, 500 g",
  "Peanut Butter, Creamy 400 g",
  "Honey Jar, 350 g",
];

export const products: Product[] = productNames.map((name, i) => {
  const price = Math.round((3 + ((i * 37) % 260)) * 100) / 100;
  const cost = Math.round((price * (55 + (i % 20))) / 100 * 100) / 100;
  const stock = i === 5 ? 9.75 : i % 7 === 0 ? 0 : Math.max(0, Math.round(120 - i * 7 + (i % 5)));
  const reorder = i % 3 === 0 ? 20 : 10;
  const catName = i % 6 === 0 ? "Household" : i % 6 === 1 ? "Beverages" : i % 6 === 2 ? "Fish and Meat" : i % 6 === 3 ? "Beverages" : i % 6 === 4 ? "Baby Skincare" : "Household";
  return {
    id: `p-${i + 1}`,
    sku: `SKU-${String(1001 + i)}`,
    barcode: `62${String(300000000 + i * 137)}`,
    name,
    categoryId: categories.find((c) => c.name === catName)!.id,
    categoryName: catName,
    brandId: brands[i % brands.length].id,
    brandName: brands[i % brands.length].name,
    unitName: units[i % units.length].name,
    price,
    cost,
    stock,
    reorderPoint: reorder,
    status: "active",
  };
});

// Production inputs. They are catalog products like any other, flagged so the
// recipe and receiving pickers can offer only materials.
export const rawMaterials: Product[] = (
  [
    { id: "rm-1", name: "Wheat Flour", unitName: "Kilogram", cost: 0.85, stock: 240, reorderPoint: 60 },
    { id: "rm-2", name: "Sugar, Refined", unitName: "Kilogram", cost: 1.1, stock: 180, reorderPoint: 50 },
    { id: "rm-3", name: "Fresh Milk, Bulk", unitName: "Litre", cost: 0.95, stock: 90, reorderPoint: 30 },
    { id: "rm-4", name: "Eggs, Farm Tray", unitName: "Tray", cost: 6.5, stock: 40, reorderPoint: 15 },
    { id: "rm-5", name: "Baking Powder", unitName: "Kilogram", cost: 4.2, stock: 12, reorderPoint: 5 },
  ] as const
).map((m, i) => ({
  ...m,
  sku: `SKU-RM${String(i + 1).padStart(2, "0")}`,
  barcode: `62${String(300000100 + i * 137)}`,
  categoryId: categories.find((c) => c.name === "Groceries")!.id,
  categoryName: "Groceries",
  brandId: brands.find((b) => b.name === "Unbranded")!.id,
  brandName: "Unbranded",
  price: 0,
  status: "active" as const,
  saleable: false,
  purchasable: true,
  rawMaterial: true,
}));
products.push(...rawMaterials);

// Finished goods are counted the way production counts them, not by weight.
const productionUnits: Record<string, string> = { "p-6": "Carton", "p-8": "Piece" };
for (const product of products) {
  const unit = productionUnits[product.id];
  if (unit) product.unitName = unit;
}

// Channel overrides, written against the base unit — the unit the till sells in.
// Only the difference from the shelf price is stored; a product with no row for a
// channel simply costs the shelf price to that channel's customers, which is the
// rule in lib/data/pricing.ts, not an accident of this seed.
const channelDiscountPercent: Record<string, number> = { WHOLESALE: 12, VIP: 8, STAFF: 25 };
for (const product of products) {
  if (product.rawMaterial || product.price <= 0) continue;
  const n = Number(product.id.replace(/\D/g, ""));
  const code = n % 3 === 0 ? "WHOLESALE" : n % 4 === 0 ? "VIP" : n % 5 === 0 ? "STAFF" : null;
  if (!code) continue;
  const off = (channelDiscountPercent[code] ?? 0) / 100;
  product.priceChannels = [
    {
      unitName: product.unitName,
      channelCode: code,
      price: Math.round(product.price * (1 - off) * 100) / 100,
      discount: 0,
    },
  ];
}

export const stockItems: StockItem[] = products.slice(0, 18).map((p, i) => {
  const onHand = p.stock;
  const status = onHand === 0 ? "out" : onHand <= p.reorderPoint ? "low" : "in_stock";
  return {
    id: p.id,
    productId: p.id,
    productName: p.name,
    sku: p.sku,
    branchId: branches[i % 2].id,
    branchName: branches[i % 2].name,
    onHand,
    reserved: i % 5,
    incoming: i % 4 === 0 ? 24 : 0,
    reorderPoint: p.reorderPoint,
    status,
  };
});

// Materials sit in the main branch until a receiving invoice puts them elsewhere.
stockItems.push(
  ...rawMaterials.map((m) => ({
    id: `stk-${m.id}`,
    productId: m.id,
    productName: m.name,
    sku: m.sku,
    branchId: branches[0].id,
    branchName: branches[0].name,
    onHand: m.stock,
    reserved: 0,
    incoming: 0,
    reorderPoint: m.reorderPoint,
    status: (m.stock === 0 ? "out" : m.stock <= m.reorderPoint ? "low" : "in_stock") as StockItem["status"],
  })),
);

const movementTypes = ["sale", "purchase", "adjustment", "transfer_in", "transfer_out", "return"] as const;
export const stockMovements: StockMovement[] = Array.from({ length: 24 }, (_, i) => {
  const p = products[i % products.length];
  const t = movementTypes[i % movementTypes.length];
  const qty = t === "sale" || t === "transfer_out" ? -(1 + (i % 9)) : 1 + (i % 12);
  return {
    id: `mv-${i + 1}`,
    at: new Date(Date.now() - i * 3600_000 * 5).toISOString(),
    type: t,
    productName: p.name,
    sku: p.sku,
    quantity: qty,
    branchName: branches[i % 2].name,
    reference: `${t === "purchase" ? "GRN" : t === "sale" ? "RCP" : "ADJ"}-${2000 + i}`,
    staffName: staff[i % staff.length].name,
  };
});

const firstNames = ["Amara", "Bekele", "Chaltu", "Desta", "Eyob", "Fatuma", "Girma", "Hirut", "Ibrahim", "Jemila", "Kalkidan", "Lensa", "Mekonnen", "Nardos", "Omar", "Rahel", "Selam", "Tewodros", "Ubah", "Wesen"];
export const customers: Customer[] = firstNames.map((first, i) => {
  const last = ["Alemu", "Bekele", "Gebre", "Haile", "Kebede"][i % 5];
  const due = i % 5 === 0 ? Math.round((i * 137) % 4200) : 0;
  const groupName = ["Walk-in", "Regular", "Wholesale", "VIP"][i % 4];
  // The group is how the shop files a customer; the channel is what they pay, and
  // it is a field of its own so one wholesale buyer can be taken off the list
  // without moving them out of their group.
  const priceChannel =
    groupName === "Wholesale" ? "WHOLESALE" : groupName === "VIP" ? "VIP" : undefined;
  return {
    id: `cu-${i + 1}`,
    name: `${first} ${last}`,
    phone: `+251 9${String(10000000 + i * 913721).slice(0, 8)}`,
    email: i % 3 === 0 ? `${first.toLowerCase()}@example.com` : null,
    groupName,
    priceChannel,
    due,
    creditLimit: due > 0 ? 5000 : 0,
    loyaltyPoints: (i * 53) % 900,
    totalSpent: Math.round(120 + ((i * 731) % 18000)),
    visits: 4 + ((i * 7) % 90),
    createdAt: new Date(Date.now() - (i + 2) * 30 * 86400_000).toISOString().slice(0, 10),
  };
});

export const suppliers: Supplier[] = [
  { id: "su-1", name: "Nova Electronics Supply", phone: "+251 911 234 567", email: "sales@nova.example", balance: 614900, overdueBalance: 600000, productCount: 42 },
  { id: "su-2", name: "Green Valley Foods", phone: "+251 922 345 678", email: "orders@greenvalley.example", balance: 9210, overdueBalance: 0, productCount: 54 },
  { id: "su-3", name: "Metro Distribution", phone: "+251 933 456 789", email: "hello@metrodist.example", balance: 24700, overdueBalance: 11800, productCount: 122 },
  { id: "su-4", name: "Sunrise Beverages", phone: "+251 944 567 890", email: "trade@sunrisebev.example", balance: 0, overdueBalance: 0, productCount: 31 },
  { id: "su-5", name: "Highland Coffee Export", phone: "+251 955 678 901", email: "export@highland.example", balance: 5600, overdueBalance: 0, productCount: 18 },
];

/**
 * Tender types the business accepts. Everything that asks "how was this paid?"
 * reads this through paymentTypesStore, so a sale, a receipt and a supplier
 * payment can no longer spell the same method three different ways.
 */
export const paymentTypes: PaymentTypeRow[] = [
  { id: "pt-1", name: "Cash", code: "cash", kind: "Cash", accountName: "Main cash drawer", atTill: true, atSale: true, atPurchase: false, active: true, defaultSale: true, defaultPurchase: false },
  { id: "pt-2", name: "Card", code: "card", kind: "Card", accountName: "Commercial Bank", atTill: true, atSale: true, atPurchase: true, active: true, defaultSale: false, defaultPurchase: false },
  { id: "pt-3", name: "Mobile money", code: "mobile_money", kind: "Wallet", accountName: "Mobile wallet", atTill: true, atSale: true, atPurchase: true, active: true, defaultSale: false, defaultPurchase: false },
  { id: "pt-4", name: "Bank transfer", code: "bank_transfer", kind: "Bank", accountName: "Commercial Bank", atTill: false, atSale: true, atPurchase: true, active: true, defaultSale: false, defaultPurchase: true },
  // Money out only — a customer can never pay with it.
  { id: "pt-5", name: "Cheque", code: "cheque", kind: "Bank", accountName: "Commercial Bank", atTill: false, atSale: false, atPurchase: true, active: true, defaultSale: false, defaultPurchase: false },
  // Switched off: it still shows on older sales, but is offered nowhere new.
  { id: "pt-6", name: "Store credit", code: "store_credit", kind: "Credit", accountName: "", atTill: false, atSale: true, atPurchase: false, active: false, defaultSale: false, defaultPurchase: false },
];

const saleStatuses = ["completed", "completed", "completed", "due", "voided", "returned", "part_returned"] as const;
// History only ever used money-in types, including the retired one, so the delete
// protection on Payment types has something real to find.
const methods = paymentTypes.filter((p) => p.atSale).map((p) => p.name);

export const sales: Sale[] = Array.from({ length: 30 }, (_, i) => {
  const status = saleStatuses[i % saleStatuses.length];
  const total = Math.round((45 + ((i * 911) % 3400)) * 100) / 100;
  const grand = status === "voided" ? 0 : total;
  // VAT attribution, arithmetically true: the seeded prices are treated as
  // tax-inclusive, so net + tax always equals the printed total. Types are
  // deterministic — mostly Standard, a few Reduced, a couple Zero-rated — so
  // the tax report has real type groups to show on first load.
  const rate = i % 7 === 3 ? 5 : i % 11 === 5 ? 0 : 15;
  const tax = Math.round((grand * rate) / (100 + rate) * 100) / 100;
  return {
    id: `sa-${i + 1}`,
    receiptNo: `SAL-${String(205 - i).padStart(6, "0")}`,
    at: new Date(Date.now() - i * 2.2 * 3600_000).toISOString(),
    customerName: i % 6 === 0 ? customers[i % customers.length].name : "Walk-in Customer",
    staffName: i % 3 === 0 ? "Demo Cashier" : i % 3 === 1 ? "Demo Owner" : "Demo Manager",
    branchName: i % 4 === 0 ? branches[1].name : branches[0].name,
    channel: i % 2 === 0 ? "in-store" : "back-office",
    items: 1 + (i % 11),
    total: grand,
    subtotal: Math.round((grand - tax) * 100) / 100,
    tax,
    taxRate: rate,
    vatTypeId: rate === 15 ? "vat-1" : rate === 5 ? "vat-2" : "vat-3",
    vatType: rate === 15 ? "Standard" : rate === 5 ? "Reduced" : "Zero-rated",
    method: methods[i % methods.length],
    status,
  };
});

// Products the purchasing side can actually order: the pool the seeded PO lines
// draw from, so price history names real catalog items.
const purchasableProducts = products.filter(
  (p) => p.status === "active" && p.purchasable !== false,
);

export const purchaseOrders: PurchaseOrder[] = Array.from({ length: 12 }, (_, i) => {
  const statuses = ["draft", "sent", "partially_received", "received"] as const;
  const status = statuses[i % statuses.length];
  const at = new Date(Date.now() - (i + 2) * 3 * 86400_000);
  const expected = new Date(at.getTime() + (5 + (i % 6)) * 86400_000);
  // Line detail, so the price-history dialog and the "last cost" column have a
  // real trail to read: what was bought, from whom, when, and at what unit cost.
  // Deterministic index math, never Math.random — the seed must render the same
  // on the server and the browser.
  const orderItems = Array.from({ length: 3 + (i % 3) }, (_, k) => {
    const product = purchasableProducts[(i * 2 + k * 5) % purchasableProducts.length];
    return {
      productId: product.id,
      productName: product.name,
      quantity: 2 + ((i * 3 + k * 7) % 14),
      unitCost: Math.round(product.cost * (0.9 + ((i + k * 3) % 18) / 100) * 100) / 100,
      unitName: product.unitName,
    };
  });
  // Purchase VAT attribution, arithmetically true: the total is treated as
  // incl. Input standard 15%, so subtotal + tax always equals what the order
  // shows. One type for all seeds keeps the demo honest — the purchase side
  // has a single seeded rate.
  const poTotal = Math.round(900 + ((i * 1837) % 21000));
  const poTax = Math.round((poTotal * 15) / 115 * 100) / 100;
  return {
    id: `po-${i + 1}`,
    orderNo: `PO-2026-${String(3110 - i)}`,
    supplierName: suppliers[i % suppliers.length].name,
    branchName: branches[i % 2].name,
    at: at.toISOString().slice(0, 10),
    expectedAt: expected.toISOString().slice(0, 10),
    lines: orderItems.length,
    total: poTotal,
    subtotal: Math.round((poTotal - poTax) * 100) / 100,
    tax: poTax,
    taxRate: 15,
    vatTypeId: "vat-5",
    vatType: "Input standard",
    items: orderItems,
    status,
  };
});

export const supplierBills: SupplierBill[] = Array.from({ length: 10 }, (_, i) => {
  const total = Math.round(500 + ((i * 991) % 9800));
  const statuses: SupplierBill["status"][] = ["open", "overdue", "part_paid", "paid", "overdue"];
  const status = i === 0 ? "overdue" : statuses[i % statuses.length];
  const paid = status === "paid" ? total : status === "part_paid" ? Math.round(total * 0.4) : 0;
  return {
    id: `sb-${i + 1}`,
    billNo: `BILL-2026-${String(1180 - i)}`,
    supplierName: i === 0 ? "Nova Electronics Supply" : suppliers[i % suppliers.length].name,
    at: new Date(Date.now() - (i + 4) * 6 * 86400_000).toISOString().slice(0, 10),
    dueAt: new Date(Date.now() + (i % 3 === 0 ? -13 : 4 - (i % 4)) * 86400_000).toISOString().slice(0, 10),
    total: i === 0 ? 600000 : total,
    paid: i === 0 ? 0 : paid,
    status: i === 0 ? "overdue" : status,
  };
});

export const registers: Register[] = [
  // Each row is one shift. `terminalId` is what ties it to a counter; a till
  // opens a new row per shift instead of reopening this one, so the count and
  // variance below stay as they were left.
  { id: "rg-1", terminalId: "pos-main", name: "Register 1", branchId: "br-1", branchName: "Main Branch", status: "open", openedBy: "Demo Cashier", openedAt: new Date(Date.now() - 4.5 * 3600_000).toISOString(), float: 200, cashSales: 8430.5, expectedCash: 8630.5 },
  { id: "rg-2", name: "Register 2", branchId: "br-1", branchName: "Main Branch", status: "open", openedBy: "Demo Owner", openedAt: new Date(Date.now() - 2 * 3600_000).toISOString(), float: 150, cashSales: 3210, expectedCash: 3360 },
  { id: "rg-3", terminalId: "pos-mall", name: "Register 1", branchId: "br-2", branchName: "Mall", status: "closed", openedBy: "Sara Tesfaye", openedAt: new Date(Date.now() - 9 * 3600_000).toISOString(), float: 200, cashSales: 12480.25, expectedCash: 12680.25 },
];

export const notifications: NotificationItem[] = [
  { id: "n-1", title: "Drawer count needs approval", body: "Demo Cashier closed Register 1 at Main Branch with a $42.50 variance.", at: new Date(Date.now() - 25 * 60000).toISOString(), read: false, kind: "approval" },
  { id: "n-2", title: "Low stock alert", body: "12 items are at or below their reorder point.", at: new Date(Date.now() - 2 * 3600_000).toISOString(), read: false, kind: "stock" },
  { id: "n-3", title: "Purchase order overdue", body: "PO-2026-3106 from Nova Electronics Supply passed its expected date.", at: new Date(Date.now() - 5 * 3600_000).toISOString(), read: false, kind: "stock" },
  { id: "n-4", title: "New team member invited", body: "Yonas Bekele was invited as Stock Keeper at Mall.", at: new Date(Date.now() - 26 * 3600_000).toISOString(), read: true, kind: "system" },
  { id: "n-5", title: "Daily target reached", body: "Main Branch hit today's sales target at 13:40.", at: new Date(Date.now() - 30 * 3600_000).toISOString(), read: true, kind: "sale" },
];

export const expenses: Expense[] = Array.from({ length: 12 }, (_, i) => ({
  id: `ex-${i + 1}`,
  at: new Date(Date.now() - (i + 1) * 36 * 3600_000).toISOString().slice(0, 10),
  categoryName: ["Rent", "Utilities", "Salaries", "Transport", "Supplies", "Marketing"][i % 6],
  description: ["Monthly shop rent", "Electricity bill", "November payroll", "Delivery van fuel", "Packaging bags", "Social media ads"][i % 6],
  amount: Math.round(150 + ((i * 831) % 5600)),
  paidFrom: ["Main Cash Drawer", "Commercial Bank A/C", "Mobile Wallet"][i % 3],
  staffName: staff[i % staff.length].name,
  status: i % 5 === 0 ? "pending" : "recorded",
}));

export const attendance: AttendanceEntry[] = staff.map((s, i) => ({
  id: `at-${i + 1}`,
  staffName: s.name,
  date: new Date().toISOString().slice(0, 10),
  clockIn: i === 4 ? null : `0${8 + (i % 2)}:${String((i * 13) % 60).padStart(2, "0")}`,
  clockOut: i === 4 ? null : `1${6 + (i % 2)}:0${i % 6}`,
  status: i === 4 ? "absent" : i === 1 ? "late" : i === 3 ? "on_break" : "on_time",
  workedHours: i === 4 ? 0 : 8 - (i % 2),
}));

export const leaveRequests: LeaveRequest[] = [
  { id: "lv-1", staffName: "Demo Cashier", type: "Annual", from: "2026-12-20", to: "2026-12-28", days: 8, status: "pending", reason: "Family holiday" },
  { id: "lv-2", staffName: "Sara Tesfaye", type: "Sick", from: "2026-12-10", to: "2026-12-11", days: 2, status: "pending", reason: "Doctor appointment" },
  { id: "lv-3", staffName: "Demo Manager", type: "Annual", from: "2026-11-30", to: "2026-12-04", days: 5, status: "approved", reason: "Personal" },
];

// --------------------------- Dashboard data -------------------------------
// Shape mirrors the real Posify dashboard (owner view, "Today" period).

export const dashboardKpis: DashboardKpi = {
  netSales: 918.36,
  netSalesChange: 8.4,
  orders: 8,
  ordersChange: 33.3,
  profit: 574.04,
  profitChange: 12.1,
  avgOrder: 114.8,
  avgOrderChange: 8.6,
  customers: 1,
  customersChange: 0,
  returns: 0,
  returnsChange: 0,
};

export const salesOverviewToday: SalesPoint[] = [
  { time: "12 AM", sales: 0, previous: 0 }, { time: "1 AM", sales: 16.07, previous: 0 },
  { time: "2 AM", sales: 11.92, previous: 0 }, { time: "3 AM", sales: 31.27, previous: 0 },
  { time: "4 AM", sales: 502.98, previous: 2.48 }, { time: "5 AM", sales: 14.58, previous: 9.63 },
  { time: "6 AM", sales: 210.61, previous: 0 }, { time: "7 AM", sales: 131.55, previous: 44.41 },
  { time: "8 AM", sales: 0, previous: 0 }, { time: "9 AM", sales: 0, previous: 0 },
  { time: "10 AM", sales: 0, previous: 0 }, { time: "11 AM", sales: 0, previous: 0 },
  { time: "12 PM", sales: 0, previous: 0 }, { time: "1 PM", sales: 0, previous: 0 },
  { time: "2 PM", sales: 0, previous: 0 }, { time: "3 PM", sales: 0, previous: 0 },
  { time: "4 PM", sales: 0, previous: 0 }, { time: "5 PM", sales: 0, previous: 0 },
  { time: "6 PM", sales: 0, previous: 0 }, { time: "7 PM", sales: 0, previous: 0 },
  { time: "8 PM", sales: 0, previous: 0 }, { time: "9 PM", sales: 0, previous: 0 },
  { time: "10 PM", sales: 0, previous: 0 }, { time: "11 PM", sales: 0, previous: 0 },
];

export const salesOverviewWeek: SalesPoint[] = [
  { time: "Tue", sales: 647.12, previous: 602.34 }, { time: "Wed", sales: 812.4, previous: 791.22 },
  { time: "Thu", sales: 903.78, previous: 861.5 }, { time: "Fri", sales: 1240.9, previous: 1105.4 },
  { time: "Sat", sales: 1580.25, previous: 1420.8 }, { time: "Sun", sales: 1120.6, previous: 1204.1 },
  { time: "Mon", sales: 918.36, previous: 845.9 },
];

export const salesOverviewMonth: SalesPoint[] = [
  { time: "1", sales: 2100, previous: 1950 }, { time: "5", sales: 2450, previous: 2300 },
  { time: "10", sales: 2890, previous: 2740 }, { time: "15", sales: 3120, previous: 3010 },
  { time: "20", sales: 2980, previous: 3110 }, { time: "25", sales: 3340, previous: 3180 },
  { time: "30", sales: 3705.51, previous: 3420 },
];

export const branchPerformance: BranchPerformance[] = [
  { id: "br-1", name: "Main Branch", netSales: 903.78, orders: 6, avgOrder: 150.63, target: 2000, trend: 239 },
  { id: "br-2", name: "Mall", netSales: 14.58, orders: 2, avgOrder: 7.29, target: 1000, trend: null },
];

export const categoryMix: CategorySlice[] = [
  { name: "Household", value: 546.61, color: "var(--color-chart-1)" },
  { name: "No category", value: 200.0, color: "var(--color-chart-3)" },
  { name: "Fish and Meat", value: 95.64, color: "var(--color-chart-4)" },
  { name: "Beverages", value: 52.72, color: "var(--color-chart-2)" },
  { name: "Baby Skincare", value: 7.97, color: "var(--color-chart-6)" },
  { name: "Other (2)", value: 15.42, color: "var(--color-chart-5)" },
];

export const busyHours: BusyHour[] = [
  { day: "Mon", hours: [1, 0, 1, 0, 3, 1, 2, 1, 0, 8, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { day: "Tue", hours: [0, 2, 1, 3, 1, 3, 2, 3, 1, 0, 1, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { day: "Wed", hours: [2, 0, 3, 0, 1, 0, 1, 0, 4, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { day: "Thu", hours: [0, 1, 0, 4, 2, 8, 1, 0, 8, 2, 1, 2, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { day: "Fri", hours: [0, 2, 1, 4, 1, 0, 1, 2, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { day: "Sat", hours: [1, 0, 1, 0, 2, 0, 1, 0, 1, 5, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { day: "Sun", hours: [4, 1, 3, 1, 0, 1, 3, 0, 1, 0, 2, 0, 1, 2, 0, 3, 0, 1, 0, 1, 0, 1, 0, 0] },
];

export const topProducts: TopProduct[] = [
  { id: "p-1", name: "ARM & HAMMER Carpet Odor Eliminator, Extra Strength, 30 oz", sku: "SKU-1001", qty: 11, revenue: 43.67 },
  { id: "p-2", name: "Alani Nu Cotton Candy, 12 fl oz", sku: "SKU-1002", qty: 8, revenue: 21.44 },
  { id: "p-3", name: "Beef Stew Meat, Family Pack, 1.75 - 2.25 lb Tray", sku: "SKU-1003", qty: 6, revenue: 95.64 },
  { id: "p-4", name: "7 Brew Energy Ocean Breeze, Sugar Free, 12 fl oz", sku: "SKU-1004", qty: 6, revenue: 17.88 },
  { id: "p-5", name: "ARM & HAMMER Baking Soda, 8 oz Box", sku: "SKU-1005", qty: 4, revenue: 502.94 },
];

export const recentTransactions: Transaction[] = [
  { id: "t-1", time: "07:06 AM", kind: "sale", reference: "SAL-000205", customer: "Walk-in Customer", method: "Cash", amount: 17.27, status: "Paid", staffName: "Demo Cashier" },
  { id: "t-2", time: "07:02 AM", kind: "sale", reference: "SAL-000204", customer: "Walk-in Customer", method: "Card", amount: 171.61, status: "Paid", staffName: "Demo Owner" },
  { id: "t-3", time: "06:08 AM", kind: "sale", reference: "SAL-000203", customer: "Walk-in Customer", method: "Cash", amount: 200.0, status: "Paid", staffName: "Demo Owner" },
  { id: "t-4", time: "05:43 AM", kind: "sale", reference: "SAL-000202", customer: "Walk-in Customer", method: "Bank transfer", amount: 10.61, status: "Paid", staffName: "Demo Cashier" },
  { id: "t-5", time: "05:42 AM", kind: "sale", reference: "SAL-000201", customer: "Walk-in Customer", method: "Cash", amount: 3.97, status: "Paid", staffName: "Demo Cashier" },
  { id: "t-6", time: "04:32 AM", kind: "sale", reference: "SAL-000200", customer: "Amara Alemu", method: "Card", amount: 502.94, status: "Paid", staffName: "Demo Owner" },
];

export const lowStockRows: LowStockRow[] = [
  { id: "p-6", name: "Kaju Katli Test", sku: "SKU-1006", onHand: 9.75, reorderPoint: 20, incoming: 0, toOrder: 11, status: "low" },
  { id: "p-1", name: "ARM & HAMMER Carpet Odor Eliminator, Extra Strength, 30 oz", sku: "SKU-1001", onHand: 0, reorderPoint: 20, incoming: 24, toOrder: 20, status: "out" },
  { id: "p-8", name: "Sourdough Bread, 24 oz Loaf", sku: "SKU-1008", onHand: 8, reorderPoint: 10, incoming: 0, toOrder: 2, status: "low" },
  { id: "p-15", name: "Pasta Penne, 500 g", sku: "SKU-1015", onHand: 5, reorderPoint: 20, incoming: 0, toOrder: 15, status: "low" },
];

export const billsDue: BillRow[] = [
  { id: "sb-1", supplier: "Nova Electronics Supply", billNo: "BILL-2026-1180", dueAt: new Date(Date.now() - 13 * 86400_000).toISOString().slice(0, 10), amount: 600000, status: "overdue" },
  { id: "sb-3", supplier: "Metro Distribution", billNo: "BILL-2026-1178", dueAt: new Date(Date.now() + 4 * 86400_000).toISOString().slice(0, 10), amount: 6354, status: "due_soon" },
];

export const financialSummary: FinancialSummary = {
  cashAndBank: 86795.95,
  receivables: 18400,
  payables: 614900,
  totalSales: 3705.51,
  expenses: 6.05,
  netProfit: -537.22,
  thisMonth: { sales: 3705.51, profit: -537.22 },
  lastMonth: { sales: 32480.4, profit: 5210.75 },
};

export const cashPositions = {
  cashOnHand: 135308.66,
  bank: -48412.71,
  inTransit: -100.0,
};
