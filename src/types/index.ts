// Domain types shared by the frontend.
// When the backend is added, these become the API response contracts.

export type Branch = {
  id: string;
  name: string;
  city: string;
  isDefault?: boolean;
};

export type StaffMember = {
  id: string;
  name: string;
  email: string;
  role: string;
  branchId: string;
  status: "active" | "inactive" | "invited";
  createdAt: string;
  /** Paid leave days allowed per year. Defaults to DEFAULT_LEAVE_ALLOWANCE. */
  annualLeaveDays?: number;
  /** Monthly gross, used by the payroll run. */
  baseSalary?: number;
  /**
   * Salted hash of the member's counter PIN. Only a hash is stored, and only the
   * server compares it in a real deployment (Argon2id); the browser never holds
   * the digits. Empty means the member cannot open a counter yet.
   */
  posPinHash?: string;
  posPinSalt?: string;
  /**
   * The numeric ID a member types at the counter keypad. Names are for people;
   * a shared terminal asks for a number a cashier can memorise.
   */
  posUserId?: string;
};

/**
 * Who decided a request and when. Left optional because the seeded history was
 * never decided inside the app.
 */
export type Decision = {
  decidedBy?: string;
  decidedAt?: string;
  decisionNote?: string;
};

export type Role = {
  id: string;
  name: string;
  description: string;
  staffCount: number;
  permissions: string[];
};

export type Category = {
  id: string;
  name: string;
  parentId: string | null;
  productCount: number;
};

export type Brand = {
  id: string;
  name: string;
  productCount: number;
};

export type Unit = {
  id: string;
  name: string;
  /** Doubles as the unit code on products: the product form fills it from here. */
  abbreviation: string;
  /**
   * A FIXED number of base units this unit always holds (Carton ×24). Left
   * undefined when the size varies per product (a "Pack" of 6 or of 10) — the
   * product form only autowrites a fraction when one exists here.
   */
  fraction?: number;
  /**
   * A base unit is what stock of a product is counted in — its fraction is 1
   * by definition, and it is the unit every other unit of the product is
   * carved from. The product form's first (locked) row may only pick these.
   */
  isBase?: boolean;
};

// Sub-records edited on the product form's tabs. They ride along on the product
// for now because the store is in memory; each maps to its own table (with
// product_id) once the backend lands — schema.sql has no counterpart yet.
export type ProductUnit = {
  unitName: string;
  unitCode: string;
  barcode: string;
  /**
   * Any further code that means this same unit: a vendor's EAN beside the shop's
   * own, an inner-pack label, a loyalty card. Each one is unique across the whole
   * catalog — two products answering to one code is a mis-scan at the till — and
   * all of them are searched, so `barcodesOf()` in lib/data/product-search is the
   * place that knows the full set. Optional because rows saved before this
   * existed carry only the one barcode.
   */
  altBarcodes?: string[];
  /** How many of this unit make up the base unit: 1 = each, 0.5 = half, 12 = case. */
  fraction: number;
  costPrice: number;
};

export type ProductPriceChannel = {
  unitName: string;
  channelCode: string;
  price: number;
  /** Percentage off the channel price. */
  discount: number;
};

/**
 * The price-channel master: a named list price a product can be sold at. One row
 * per channel (walk-in retail, wholesale, staff…), and the code is what products
 * and customers store — `ProductPriceChannel.channelCode` and
 * `Customer.priceChannel` — the same way those records name their unit, branch or
 * tender rather than linking an id.
 *
 * Exactly one row carries `isDefault`: that channel *is* the shelf price, so its
 * per-product prices are what `Product.price` holds and what an unassigned
 * customer pays. Every other channel only overrides for the customers assigned to
 * it. See lib/data/pricing.ts, which is the only place that decides a price.
 */
export type PriceChannelRow = {
  id: string;
  /** Machine key stored on products and customers: "wholesale". Uppercase, stable. */
  code: string;
  /** What the screens call it: "Wholesale". */
  name: string;
  note?: string;
  /** The shelf price. One channel only; the form refuses a second. */
  isDefault?: boolean;
  /**
   * Retiring a channel stops it overriding prices at the till while the products
   * and customers that name it keep their history — the code on an old sale still
   * resolves to this row.
   */
  status: "active" | "archived";
};

export type ProductThreshold = {
  unitName: string;
  /** All three are counted in `unitName`, not in base units — convert with
   * lib/data/uom toBase before comparing them with an on-hand figure. */
  min: number;
  max: number;
  reorderAlert: number;
};

export type ProductTax = {
  category: string;
  rate: number;
  inclusive: boolean;
  exempt: boolean;
  /**
   * The shared VAT types this product is bought and sold under (vat_types
   * rows). saleVatId drives every sale document, purchaseVatId every purchase
   * one. category/rate stay filled from the sale type for paper and reports
   * that predate the master — the master is the source, these are its echo.
   */
  saleVatId?: string;
  purchaseVatId?: string;
};

/**
 * One VAT classification in the app-wide master: a name, a percentage, and
 * which side of trade it may be applied to. Every tax picker in the
 * (purchase, sale, product, till, settings) reads this list instead of typing a
 * number, so "Standard" means the same percentage everywhere and a rate change
 * is one edit on one row.
 */
export type VatType = {
  id: string;
  name: string;
  /** Percentage, numeric(5,2) in the schema: 15 = 15%. */
  rate: number;
  /** sale = output VAT, purchase = input VAT, both = usable either way. */
  kind: "sale" | "purchase" | "both";
  note?: string;
};

export type Product = {
  id: string;
  sku: string;
  barcode: string;
  name: string;
  categoryId: string;
  categoryName: string;
  brandId: string;
  brandName: string;
  unitName: string;
  price: number;
  cost: number;
  /** BASE units, the sum of the branch rows. Never a display figure. */
  stock: number;
  reorderPoint: number;
  status: "active" | "archived";
  /** Availability flags. Absent on rows that predate them, where "on" is the default. */
  saleable?: boolean;
  purchasable?: boolean;
  /** Consumed by recipes rather than sold. Pickers for materials/outputs filter on it. */
  rawMaterial?: boolean;
  // Product form tabs. Optional so existing catalog rows and the products list
  // are unaffected until a product is re-saved through the new form.
  nameAlt?: string;
  description?: string;
  productUnits?: ProductUnit[];
  priceChannels?: ProductPriceChannel[];
  thresholds?: ProductThreshold[];
  tax?: ProductTax;
  /**
   * Loyalty override. `default` earns at the shop rate, `fixed` earns
   * `loyaltyPoints` per unit sold, `none` earns nothing — the two levers a shop
   * actually asks for: reward a margin-heavy line, mute a loss-leader.
   * Absent reads as `default`, so the existing catalog is unaffected.
   */
  loyaltyMode?: "default" | "fixed" | "none";
  loyaltyPoints?: number;
};

export type StockItem = {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  branchId: string;
  branchName: string;
  /** BASE units — the ledger's unit of truth. Display converts with uom. */
  onHand: number;
  reserved: number;
  incoming: number;
  /** BASE units, like onHand: the comparison is only valid in one unit. */
  reorderPoint: number;
  status: "in_stock" | "low" | "out";
  /** Stock Counts only: book on-hand at the moment the count was taken. */
  expected?: number;
  /** Stock Counts only: counted − expected. Non-zero means the shelf and book disagree. */
  variance?: number;
  /** Stock Counts only: when the count was recorded. */
  countedAt?: string;
};

export type StockMovement = {
  id: string;
  at: string;
  type: "sale" | "purchase" | "adjustment" | "transfer_in" | "transfer_out" | "return" | "production_in" | "production_out";
  productName: string;
  sku: string;
  quantity: number;
  branchName: string;
  reference: string;
  staffName: string;
  /** Set by flows that know the ids, so the ledger can be reconciled exactly. */
  productId?: string;
  branchId?: string;
  /** Why the movement happened (adjustment reason, count variance, transfer route). */
  note?: string;
};

/**
 * A stock transfer is a document (schema: stock_transfers) whose movement
 * ledger is the per-line transfer_out/transfer_in rows sharing its reference.
 * Statuses follow the transfer_state enum; the app posts both legs at creation
 * (status "received"), leaving the earlier states for an approval flow.
 */
export type StockTransfer = {
  id: string;
  reference: string;
  at: string;
  fromBranchId: string;
  fromBranchName: string;
  toBranchId: string;
  toBranchName: string;
  status: "draft" | "requested" | "approved" | "shipped" | "received" | "declined";
  staffName: string;
  notes?: string;
  lines: {
    productId: string;
    productName: string;
    sku: string;
    /** Always the BASE-unit quantity — the ledger's unit of truth. */
    quantity: number;
    /**
     * What the typist entered in, when not the base unit (e.g. "box ×12").
     * Snapshotted, never re-read from the product: a carton that later shrinks
     * to 12 must not re-interpret this line. `baseUnitName` rides along so a
     * reprint says "48 Piece" even after the base unit is renamed.
     */
    unitName?: string;
    unitCode?: string;
    fraction?: number;
    baseUnitName?: string;
    baseUnitCode?: string;
  }[];
};

export type Customer = {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  groupName: string;
  /**
   * The price channel this customer buys at — a `PriceChannelRow.code`. Left empty
   * they pay the shelf price like anyone else; set, every product priced in that
   * channel is sold to them at the channel's price. lib/data/pricing.ts applies it.
   */
  priceChannel?: string;
  due: number;
  creditLimit: number;
  loyaltyPoints: number;
  totalSpent: number;
  visits: number;
  createdAt: string;
};

export type Supplier = {
  id: string;
  name: string;
  phone: string;
  email: string;
  balance: number;
  overdueBalance: number;
  productCount: number;
};

export type Sale = {
  id: string;
  receiptNo: string;
  at: string;
  customerName: string;
  staffName: string;
  branchName: string;
  channel: "in-store" | "back-office";
  items: number;
  total: number;
  method: string;
  /**
   * The price channel the line prices came from (`PriceChannelRow.code`), recorded
   * at the time of sale. Like `lines`, it is a snapshot: renaming or retiring the
   * channel afterwards must not rewrite what this customer was actually charged at.
   */
  priceChannel?: string;
  status: "completed" | "voided" | "returned" | "part_returned" | "due";
  /** The counter that took the money, so a void knows which drawer to reverse. */
  terminalId?: string;
  /**
   * The client's key for this sale attempt. A retried request — a double tap, a
   * dropped connection, a reload — carries the same key, and the sale is written
   * once. The database enforces it with a unique index, not with a read-then-write
   * check, which is what makes it hold under two tills at once.
   */
  idempotencyKey?: string;
  /**
   * What was actually rung up. A sale that only stores a count cannot be
   * reversed line by line, and a return or a credit note has nothing to read.
   */
  lines?: SaleLine[];
  /** A void is never a delete: the row keeps who reversed it and why. */
  voidedAt?: string;
  voidedBy?: string;
  voidReason?: string;
  /**
   * Invoice maths and terms. Optional because the seeded history and the POS
   * receipts predate them; a missing discount/tax simply reads as zero.
   */
  subtotal?: number;
  discount?: number;
  /** "amount" or "percent" — how the document-level discount above was typed. */
  discountMode?: string;
  /** Total taken off by the per-line discounts. */
  lineDiscount?: number;
  taxRate?: number;
  /**
   * Which shared VAT type produced that rate, captured at issue time: paper
   * keeps the percentage it was printed with even if the master is edited —
   * or retired — later.
   */
  vatTypeId?: string;
  vatType?: string;
  tax?: number;
  dueAt?: string;
  notes?: string;
  /**
   * The customer as an id. `customerName` is what a receipt prints and what the
   * seeded history holds; two people can share a name, and loyalty is exactly
   * the place where that stops being cosmetic. Same reasoning as `terminalId`
   * above: the human string stays for the paper, the id does the work.
   */
  customerId?: string;
  /**
   * How the total was actually paid. A gift card plus cash plus points is one
   * sale, and a single `method` string cannot say so — nor can it tell the
   * drawer which part of the money was physical cash. `method` remains the
   * summary every existing list, report and print sheet shows.
   */
  tenders?: SaleTender[];
  /** Points this sale earned, kept so a void can take exactly that back. */
  pointsEarned?: number;
  /** Points spent on this sale and the money they were worth at the time. */
  pointsRedeemed?: number;
  pointsValue?: number;
  /**
   * Return rows only. `originalReceiptNo` links the return to the sale it
   * refunds, so a second return sees what was already taken back; `restocked`
   * records whether the goods physically went back on the shelf (a damaged
   * refund does not add stock); `returnReason` keeps why.
   */
  originalReceiptNo?: string;
  restocked?: boolean;
  returnReason?: string;
};

/**
 * One payment against a sale. `method` names a payment type for real money and
 * the two internal tenders otherwise, so the till's "how was this paid?" panel
 * is one list instead of three special cases.
 */
export type SaleTender = {
  method: string;
  amount: number;
  /** Set when the money came off a particular stored-value card. */
  giftCardId?: string;
  /** Set when the tender was loyalty points, and how many were spent. */
  points?: number;
};

export type SaleItem = {
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  total: number;
};

/** One line as the till rang it: the price on the paper, not the current one. */
export type SaleLine = {
  productId: string;
  productName: string;
  sku: string;
  /**
   * What the cashier typed. The stock ledger converts it with `fraction`
   * (lib/data/uom toBase) because stock is stored in base units; the money on
   * this line is quantity × unitPrice, in the same typed unit. Absent fraction
   * means the line was rung in base units, which is what the till does today.
   */
  quantity: number;
  unitName?: string;
  unitCode?: string;
  fraction?: number;
  baseUnitName?: string;
  unitPrice: number;
  /** Money taken off this line, not a percentage. */
  discount: number;
  lineTotal: number;
};

/**
 * One past purchase of a product, as the price-history dialog reads it. `changePct`
 * is against the purchase before this one, so a cashier or buyer sees a trend,
 * not just a list of numbers.
 */
export type PurchaseHistoryRow = {
  at: string;
  supplierName: string;
  invoiceNo: string;
  quantity: number;
  unitCost: number;
  changePct?: number;
};

export type PurchaseOrder = {
  id: string;
  orderNo: string;
  supplierName: string;
  branchName: string;
  /**
   * The warehouse the goods are destined for, as an id. Receiving posts stock
   * to it, so a name is not enough: two branches can share a name and a rename
   * would leave the receipt with nowhere to land.
   */
  branchId?: string;
  at: string;
  expectedAt: string;
  lines: number;
  total: number;
  status: "draft" | "sent" | "partially_received" | "received" | "cancelled";
  /** Costing and terms, as on a sale: optional so older rows still read. */
  subtotal?: number;
  discount?: number;
  discountMode?: string;
  lineDiscount?: number;
  taxRate?: number;
  /** VAT type behind that rate, captured when the order was raised. */
  vatTypeId?: string;
  vatType?: string;
  tax?: number;
  freight?: number;
  dueAt?: string;
  notes?: string;
  /**
   * What was ordered, line by line — captured at order time so receiving can
   * turn the order into an invoice without re-asking, and so the paper and the
   * ledger describe the same quantities. Each line keeps the unit it was typed
   * in, its code and its size (5 Carton ×24 = 120 base).
   */
  items?: {
    productId: string;
    productName: string;
    quantity: number;
    unitCost: number;
    unitName?: string;
    unitCode?: string;
    fraction?: number;
    baseUnitName?: string;
  }[];
  /**
   * Return rows only: what physically left stock (so the ledger and the screen
   * agree), which account or credit the value went to, and why the goods were
   * sent back. Each returned item names the warehouse it actually left from,
   * which matters when one return draws on several.
   */
  returnedItems?: {
    productId: string;
    productName: string;
    /** As returned — the same unit it was bought in. */
    quantity: number;
    unitCost: number;
    /** Snapshot, so the stock reversal can convert without re-reading the product. */
    fraction?: number;
    baseUnitName?: string;
    branchId?: string;
    branchName?: string;
  }[];
  creditTo?: string;
  returnReason?: string;
  /** Return rows only: the invoice being returned against (specific-invoice mode). */
  invoiceNo?: string;
  returnMode?: "invoice" | "wildcard";
  supplierId?: string;
  /** Wildcard returns carry the purchase period they were raised under. */
  periodFrom?: string;
  periodTo?: string;
  warehouseMode?: "single" | "multi";
};

/**
 * What a supplier is charging: typed from scratch, or received straight from a
 * purchase order by its number (`poNo` traces the source document).
 */
export type PurchaseInvoice = {
  id: string;
  invoiceNo: string;
  poNo?: string;
  supplierName: string;
  branchName: string;
  at: string;
  dueAt?: string;
  lines: number;
  total: number;
  subtotal?: number;
  discount?: number;
  taxRate?: number;
  /** Which shared VAT type charged that rate, as bought at the time. */
  vatTypeId?: string;
  vatType?: string;
  tax?: number;
  freight?: number;
  paid: number;
  status: "open" | "part_paid" | "paid";
  /**
   * Set when this invoice has moved stock. In this shop the supplier's invoice
   * and the delivery are one document, so creating the invoice IS the receipt:
   * it posts the lines to the branch and writes a movement per line. The flag
   * is what makes a retry idempotent — an invoice that already posted must
   * never post twice.
   */
  stockPosted?: boolean;
  postedAt?: string;
  notes?: string;
  /**
   * The purchase detail a return needs: who and where as ids (the names ride
   * along for paper), and what was invoiced line by line. Optional because
   * invoices seeded before item capture only ever recorded a line count.
   */
  supplierId?: string;
  branchId?: string;
  items?: {
    productId: string;
    productName: string;
    quantity: number;
    unitCost: number;
    /** The unit the line was typed in, with its code and size, when not base. */
    unitName?: string;
    unitCode?: string;
    fraction?: number;
    baseUnitName?: string;
  }[];
};

/** App-wide preferences. One row; Settings → General edits the currency. */
export type AppSettings = {
  id: string;
  /** ISO 4217 code — "USD", "EUR", "KES"… every formatter reads it. */
  currency: string;
  /**
   * The master decimal places. Money displays round to moneyDecimals (0 for
   * dinar-style currencies, 2 standard, 3 for a dinar-with-mills shop);
   * quantities to quantityDecimals. Stored values are never truncated by
   * these — they govern what the app SHOWS, and the rounding helpers apply
   * them at the boundary where a number is typed back.
   */
  moneyDecimals?: number;
  quantityDecimals?: number;
};

/**
 * How the paper documents are numbered and taxed. One row, edited on
 * Settings → Documents; every document form reads it instead of carrying its
 * own hardcoded prefix.
 */export type DocumentSettings = {
  id: string;
  quotationPrefix: string;
  quotationNext: number;
  invoicePrefix: string;
  invoiceNext: number;
  orderPrefix: string;
  orderNext: number;
  billPrefix: string;
  billNext: number;
  purchaseInvoicePrefix: string;
  purchaseInvoiceNext: number;
  /**
   * Inventory document sequences. They share the settings counter machinery
   * because a number must survive the session and never be reused — scanning
   * existing rows for the next free number costs a table read per posting and
   * races against itself the moment two counters run at once.
   */
  stockReturnPrefix: string;
  stockReturnNext: number;
  purchaseReturnPrefix: string;
  purchaseReturnNext: number;
  adjustmentPrefix: string;
  adjustmentNext: number;
  transferPrefix: string;
  transferNext: number;
  countPrefix: string;
  countNext: number;
  /**
   * Gift card numbers come out of the same sequence machinery as the paper
   * documents, because a card code has to be unique for the same reason an
   * invoice number does: two cards reading GC-1004 means two people spending one
   * balance.
   */
  giftCardPrefix: string;
  giftCardNext: number;
  /** QTN-2026-0412 keeps the year in the middle; off gives QTN-0412. */
  useYear: boolean;
  /** 4 -> 0412. */
  padding: number;
  /** Column heading on documents: VAT, GST, Sales tax… */
  taxLabel: string;
  /**
   * Default rates, now as ids into the shared VAT master: sale documents
   * prefill from defaultSaleVatId, purchase ones from defaultPurchaseVatId.
   * defaultTaxRate stays as the sale type's echo for anything still reading a
   * bare number (the till maths); the settings form keeps them in step.
   */
  defaultTaxRate: number;
  defaultSaleVatId?: string;
  defaultPurchaseVatId?: string;
  /** When true the prices typed already include the tax. */
  taxInclusive: boolean;
  /** Days from the document date to when the customer must pay. */
  customerTermsDays: number;
  /** Days from the bill date to when you must pay the supplier. */
  supplierTermsDays: number;
  /** Printed at the foot of quotes and invoices. */
  invoiceFooter: string;
};

export type SupplierBill = {
  id: string;
  billNo: string;
  supplierName: string;
  at: string;
  dueAt: string;
  total: number;
  paid: number;
  status: "open" | "part_paid" | "paid" | "overdue";
};

/** A drawer move that is not a sale: money put in or taken out mid-shift. */
export type CashMove = {
  at: string;
  kind: "in" | "out";
  amount: number;
  /** Why the drawer changed — the reason an auditor looks for. */
  note?: string;
};

export type Register = {
  id: string;
  name: string;
  branchId: string;
  branchName: string;
  status: "open" | "closed";
  openedBy: string;
  openedAt: string;
  float: number;
  cashSales: number;
  expectedCash: number;
  /**
   * The counter this drawer belongs to. One row per shift, never one row reused:
   * a closed shift is a record of what was counted, and reopening over it would
   * erase the variance a manager still has to answer for.
   */
  terminalId?: string;
  /** Cash in/out logged against this session, newest last. */
  moves?: CashMove[];
  /** What was counted when the shift closed, and the difference from expected. */
  countedCash?: number;
  variance?: number;
  closedAt?: string;
  /** Who counted the drawer out. Not always the person who opened it. */
  closedBy?: string;
};

export type NotificationItem = {
  id: string;
  title: string;
  body: string;
  at: string;
  read: boolean;
  kind: "approval" | "stock" | "system" | "sale";
};

export type Expense = {
  id: string;
  at: string;
  categoryName: string;
  description: string;
  amount: number;
  paidFrom: string;
  staffName: string;
  status: "recorded" | "pending";
};

export type AttendanceEntry = {
  id: string;
  staffName: string;
  date: string;
  clockIn: string | null;
  clockOut: string | null;
  status: "on_time" | "late" | "absent" | "on_break";
  workedHours: number;
};

export type LeaveRequest = {
  id: string;
  staffName: string;
  type: string;
  from: string;
  to: string;
  days: number;
  status: "pending" | "approved" | "declined";
  reason: string;
} & Decision;

export type DashboardKpi = {
  netSales: number;
  netSalesChange: number;
  orders: number;
  ordersChange: number;
  profit: number;
  profitChange: number;
  avgOrder: number;
  avgOrderChange: number;
  customers: number;
  customersChange: number;
  returns: number;
  returnsChange: number;
};

export type SalesPoint = { time: string; sales: number; previous?: number };

export type BranchPerformance = {
  id: string;
  name: string;
  netSales: number;
  orders: number;
  avgOrder: number;
  target: number;
  trend: number | null;
};

export type CategorySlice = { name: string; value: number; color?: string };

export type BusyHour = { day: string; hours: number[] };

export type TopProduct = { id: string; name: string; sku: string; qty: number; revenue: number };

export type Transaction = {
  id: string;
  time: string;
  kind: "sale" | "return" | "void";
  reference: string;
  customer: string;
  method: string;
  amount: number;
  status: string;
  staffName: string;
};

export type LowStockRow = {
  id: string;
  name: string;
  sku: string;
  onHand: number;
  reorderPoint: number;
  incoming: number;
  toOrder: number;
  status: "low" | "out";
};

export type BillRow = {
  id: string;
  supplier: string;
  billNo: string;
  dueAt: string;
  amount: number;
  status: "overdue" | "due_soon";
};

export type FinancialSummary = {
  cashAndBank: number;
  receivables: number;
  payables: number;
  totalSales: number;
  expenses: number;
  netProfit: number;
  thisMonth: { sales: number; profit: number };
  lastMonth: { sales: number; profit: number };
};

export type CartLine = {
  productId: string;
  name: string;
  sku: string;
  price: number;
  quantity: number;
  discount: number;
  /**
   * Who set `price`. "channel" means the customer's price channel did, so changing
   * the customer may move it again; "manual" means the cashier typed it and no
   * recalculation is allowed to touch it. Absent means the shelf price — including
   * a cart held before channels existed, which stays at its shelf price.
   */
  priceSource?: "shelf" | "channel" | "manual";
};

// ---- Row types used by forms and their pages ----

export type OptionTemplateRow = {
  id: string;
  name: string;
  options: string[];
  products: number;
};

export type QuotationRow = Sale;

export type JournalEntryRow = {
  id: string;
  date: string;
  entry: string;
  debit: string;
  credit: string;
  amount: number;
  status: string;
};

export type AccountRow = {
  id: string;
  code: string;
  name: string;
  type: string;
  balance: number;
};

export type CashAccountRow = {
  id: string;
  account: string;
  kind: string;
  balance: number;
};

export type OwnerLoanRow = {
  id: string;
  date: string;
  kind: string;
  amount: number;
  note: string;
};

export type FixedAssetRow = {
  id: string;
  name: string;
  category: string;
  purchaseDate: string;
  cost: number;
  depreciation: string;
  value: number;
};

export type BankLineRow = {
  id: string;
  date: string;
  description: string;
  bank: number;
  book: number;
  status: string;
};

export type PeriodRow = {
  id: string;
  period: string;
  from: string;
  to: string;
  status: string;
};

export type CustomerGroupRow = {
  id: string;
  groupName: string;
  count: number;
  limit: number;
};

export type SegmentRow = {
  id: string;
  name: string;
  rule: string;
  count: number;
};

export type FollowUpRow = {
  id: string;
  name: string;
  note: string;
  due: string;
  status: string;
};

/**
 * @deprecated The old gift-card row: a typed-in `balance` and a holder's name
 * with no id behind it. Superseded by `GiftCard` + `GiftCardTxn`, where the
 * balance is the sum of the ledger. Kept only while the screens migrate.
 */
export type GiftCardRow = {
  id: string;
  code: string;
  balance: number;
  issuedTo: string;
  status: string;
};

// ---- Gift cards & loyalty --------------------------------------------------
//
// A gift card balance and a points balance are both money the business owes: the
// cash for a card has already been taken, and a point is a promise of a discount.
// That is why neither is stored as a number anyone can type into a form. Each is
// an append-only ledger, and the balance is derived from it, so that a void, a
// partial refund, an expiry or an audit can answer the only question that matters
// about a balance: what moved it, when, and who did it.

/**
 * `draft` is printed but not yet paid for or activated, so a till refuses it.
 * `frozen` is a hold a manager lifts; `voided` is permanent, for a stolen or
 * fraudulent card. `expired` and `exhausted` are never stored — they are read off
 * the balance and the expiry date, because a card must stop working at midnight
 * without anything having to run at midnight.
 */
export type GiftCardStatus = "draft" | "active" | "frozen" | "voided";

/** What a ledger entry did to the card. */
export type GiftCardTxnKind = "issue" | "reload" | "redeem" | "refund" | "adjust" | "close";

/**
 * One movement on a card. `balanceAfter` is stored rather than recomputed so a
 * printed card statement shows the balance the customer was told at the time,
 * even after later entries exist.
 */
export type GiftCardTxn = {
  id: string;
  cardId: string;
  at: string;
  kind: GiftCardTxnKind;
  /** Money onto the card is positive, money off it negative. */
  amount: number;
  balanceAfter: number;
  /** The sale the money came from or went to, so a statement links to a receipt. */
  receiptNo?: string;
  terminalId?: string;
  branchId?: string;
  /** Cashier or back-office user. Every entry has one: a balance shift with no name is a loss. */
  actor: string;
  note?: string;
};

export type GiftCard = {
  id: string;
  /** The number on the plastic. Unique, and issued from the document sequence. */
  code: string;
  /** Null for a card sold to nobody in particular — the walk-in gift card. */
  customerId: string | null;
  /** Held for the paper and for walk-ins, the way `Sale.customerName` does. */
  customerName: string;
  /** What was paid for it. Never changed: a reload is a ledger entry, not an edit. */
  issuedAmount: number;
  /** The currency the money was taken in, so a later change of app currency cannot rewrite history. */
  currency: string;
  issuedAt: string;
  activatedAt: string | null;
  /** Null means it never expires. */
  expiresAt: string | null;
  status: GiftCardStatus;
  /** Whether more money may be added. A one-use promotional card says no. */
  canReload: boolean;
  note?: string;
};

/**
 * How the shop gives points out. `pointsPerAmount` per `amountStep` of money is
 * the "per amount" lever; a product's own `loyaltyMode`/`loyaltyPoints` is the
 * "per item" lever, and it wins over this default for its own lines.
 */
export type LoyaltySettings = {
  id: string;
  enabled: boolean;
  pointsPerAmount: number;
  amountStep: number;
  /** What one point is worth when it is taken off a bill. */
  pointValue: number;
  /** Points cannot be split, so say which way the remainder goes. */
  earnRounding: "down" | "nearest" | "up";
  /** 0 = points never expire. */
  expiresAfterMonths: number;
  /** Below this the picker offers nothing, so a till cannot shave 3 points. */
  minPointsToRedeem: number;
  /** Ceiling on how much of one sale's total points may pay for. */
  maxPercentOfSale: number;
  /** Redeeming needs the holder confirmed by PIN or name, not just "anyone at the till". */
  requireAuthorisation: boolean;
};

/** `seed` is the opening figure; `expire` and `reversal` keep the maths honest later. */
export type PointTxnKind = "seed" | "earn" | "redeem" | "adjust" | "expire" | "reversal";

/**
 * One movement on one customer's balance.
 *
 * `remaining` exists for one reason: expiry has to know which grant is getting
 * old. Points spent are taken from the oldest grant first (FIFO), so an expiry
 * sweep can still see what is left of each month's earning and burn only that.
 */
export type PointTxn = {
  id: string;
  customerId: string;
  at: string;
  kind: PointTxnKind;
  /** Positive in, negative out. Always a whole number. */
  points: number;
  balanceAfter: number;
  /** Earn entries only: the part of this grant not yet spent or expired. */
  remaining?: number;
  /** Earn entries only: when `remaining` dies. Null when points never expire. */
  expiresAt?: string | null;
  receiptNo?: string;
  terminalId?: string;
  actor: string;
  note?: string;
};

export type CampaignRow = {
  id: string;
  name: string;
  channel: string;
  audience: string;
  sent: number;
  opened: number;
  status: string;
};

export type TemplateRow = {
  id: string;
  name: string;
  channel: string;
  body: string;
};

export type CouponRow = {
  id: string;
  code: string;
  type: string;
  value: string;
  used: number;
  limit: number;
  status: string;
};

export type PromotionRow = {
  id: string;
  name: string;
  kind: string;
  when: string;
  status: string;
};

export type JobOpeningRow = {
  id: string;
  title: string;
  branch: string;
  applicants: number;
  status: string;
};

export type ClaimRow = {
  id: string;
  who: string;
  title: string;
  amount: number;
  date: string;
  status: string;
} & Decision;

export type PayRunRow = {
  id: string;
  period: string;
  from: string;
  to: string;
  state: string;
  total: number;
  staffCount: number;
};

export type SupplierPaymentRow = {
  id: string;
  billNo: string;
  supplierName: string;
  amount: number;
  method: string;
  paidAt: string;
};

export type CustomerReceiptRow = {
  id: string;
  ref: string;
  date: string;
  customer: string;
  method: string;
  amount: number;
  status: string;
};

/**
 * A tender type the business accepts. Records name it (sale.method,
 * customerReceipts.method, supplierPayments.method) rather than linking an id,
 * the same way units and branches are referenced in this model. `code` matches
 * the payment_method enum in db/schema.sql for when the backend lands.
 */
export type PaymentTypeRow = {
  id: string;
  /** What the records store and the tables show: "Mobile money". */
  name: string;
  /** Stable machine key: "mobile_money". */
  code: string;
  kind: string;
  /** Cash & Bank account the money settles into; "" when it is not tracked. */
  accountName: string;
  /** Offered as a button on the POS keypad. */
  atTill: boolean;
  /** A customer can pay with it: POS and customer receipts. */
  atSale: boolean;
  /** You can settle a supplier bill with it. */
  atPurchase: boolean;
  active: boolean;
  /** Preselected on the money-in pickers. */
  defaultSale: boolean;
  /** Preselected on the money-out pickers. */
  defaultPurchase: boolean;
};

// ---- Printing ----

/**
 * The business as it appears at the head of a printed document. A tax invoice is
 * not valid without the registration numbers, so these live in their own settings
 * row rather than being scattered through the document forms.
 */
export type CompanyProfile = {
  id: string;
  /** Printed name; the legal name goes on documents that need it. */
  name: string;
  legalName: string;
  address: string;
  phone: string;
  email: string;
  /** Taxpayer identification number. */
  tin: string;
  vatNumber: string;
  /** Shown on invoices so a customer can pay in. */
  bankDetails: string;
  /** Absolute or relative image path; omitted from the print when blank. */
  logoUrl: string;
};

/** Paper a document is issued on. A4 is a full sheet for a fiscal-style invoice. */
export type PrintFormat = "thermal-80" | "thermal-58" | "a4";

/**
 * Which optional lines a till puts on the paper. A4 headers are fixed, so these
 * only drive the thermal layout. Copied onto a document when it is issued.
 */
export type PosPrintFlags = {
  logo: boolean;
  tin: boolean;
  taxLines: boolean;
  sku: boolean;
  cashier: boolean;
  barcode: boolean;
};

/**
 * One physical counter: its own paper, tax, receipt sequence, drawer and staff.
 * Several rows, because a shop has several counters and they share none of those.
 * Deliberately separate from CompanyProfile — the company block is the same on
 * every document, while everything here is a per-counter choice.
 *
 * Every rule on this type is enforced by the till itself. A rule with nothing to
 * drive does not belong on this type.
 */
export type PosTerminal = {
  id: string;
  /** What the cashier picks in the till switcher: "Main counter". */
  name: string;
  /** A disabled till drops out of the POS but keeps its history. */
  active: boolean;
  // ---- Printing ------------------------------------------------------------
  format: PrintFormat;
  /** Print when a sale completes; off leaves it to the reprint button. */
  printOnSale: boolean;
  // ---- Money rules the till applies to a sale ------------------------------
  /** Value added tax percentage charged at this counter. */
  taxRate: number;
  /** The shared VAT type that rate came from (sale scope). */
  vatTypeId?: string;
  vatType?: string;
  /** Cash rounding applied to the grand total, 0 to switch it off. */
  roundingIncrement: number;
  /** Shortcut buttons on the payment pad, ascending. */
  quickAmounts: number[];
  /** Receipt number prefix, e.g. RCP. */
  receiptPrefix: string;
  /** Next receipt number. Per till: two registers never share a sequence. */
  receiptNext: number;
  // ---- Who and where the sale belongs to ----------------------------------
  /** Used unless a customer is attached to the sale. */
  defaultCustomerName: string;
  /** Who may run this till. Empty means any active staff member may be picked. */
  staffNames: string[];
  /** Preselected at the till when that member is allowed on this counter. */
  cashierName: string;
  branchName: string;
  /** The drawer session this till balances against — Register Sessions rows. */
  registerId: string;
  /** Float laid in when the shift is opened. */
  openingCash: number;
  // ---- Counter rules -------------------------------------------------------
  /** Refuse to sell until the drawer has been opened for the shift. */
  requireShift: boolean;
  /** Every sale must carry a customer. */
  requireCustomer: boolean;
  /** Attach a customer once the total passes this. 0 switches it off. */
  customerRequiredAbove: number;
  allowDiscount: boolean;
  /** Ceiling on a line discount, as a percentage of that line's gross. */
  maxDiscountPercent: number;
  allowPriceChange: boolean;
  /** Off = the till refuses a quantity above what is on hand. */
  allowNegativeStock: boolean;
  /** Barcode gun: Enter adds the top match rather than only filtering. */
  enterAddsFirst: boolean;
  clearSearchAfterAdd: boolean;
  // ---- Money handling ------------------------------------------------------
  /**
   * The prices in the catalog already include the tax, so the till carves the
   * tax back out of the total instead of adding it on top. Getting this wrong
   * overcharges every customer by the tax rate, which is why it is a counter
   * setting and not a display preference.
   */
  taxInclusive: boolean;
  /**
   * Ask for the counter's approval PIN before a sensitive action: voiding a
   * sale outside the window, taking more cash out than the limit, or changing
   * the operator while a shift is open.
   */
  requireApproval: boolean;
  /** Salted hash of the approval PIN. Empty means no PIN has been set yet. */
  approvalPinHash: string;
  approvalPinSalt: string;
  /** Minutes after a sale in which its cashier may void it unaided. 0 = always approve. */
  voidWindowMinutes: number;
  /** Cash out above this needs approval. 0 = every cash-out needs it. */
  cashOutLimit: number;
  /** A parked sale expires after this, so an abandoned cart cannot hold stock forever. */
  holdExpiryMinutes: number;
  // ---- What goes on the receipt --------------------------------------------
  header: string;
  footer: string;
  /** Lines a customer rarely needs but an auditor does. */
  showLogo: boolean;
  showTin: boolean;
  showTaxLines: boolean;
  showItemsCode: boolean;
  showCashier: boolean;
  showBarcode: boolean;
  /** Statement under the totals, e.g. a return policy. */
  returnPolicy: string;
};

/** A line of a printed document. Stored, never resolved at print time. */
export type PrintDocumentLine = {  description: string;
  sku?: string;
  quantity: number;
  unit?: string;
  price: number;
  discount?: number;
  total: number;
};

/**
 * What was handed to the customer. Documents snapshot their own content — party
 * name, prices, footer text — because a document already printed must not change
 * when the underlying record is edited later. Corrections are a new document
 * (a credit note), never an edit of this row.
 */
export type PrintDocument = {
  id: string;
  kind: "pos-receipt" | "sale-invoice" | "quotation" | "purchase-order" | "purchase-invoice" | "payment-receipt";
  /** The document's own number, taken from the numbering rules at save time. */
  number: string;
  /** Row it came from (sale id, order id), for tracing back. */
  sourceId?: string;
  businessName: string;
  businessAddress: string;
  businessPhone: string;
  businessTin: string;
  businessVat: string;
  branchName: string;
  partyName: string;
  at: string;
  lines: PrintDocumentLine[];
  subtotal: number;
  discount: number;
  taxLabel: string;
  taxRate: number;
  tax: number;
  /**
   * True when the prices already included the tax. The paper then prints the tax
   * as "included" instead of adding it to the subtotal, so the lines still add up
   * to the total the customer paid.
   */
  taxInclusive?: boolean;
  /** What cash rounding moved the total by, printed so the arithmetic is honest. */
  rounding?: number;
  total: number;
  paid: number;
  change: number;
  method: string;
  cashierName: string;
  footer: string;
  /** The till's own line printed under the totals, copied at issue time. */
  headerText?: string;
  /** Copy of the return policy at issue time, so a later edit doesn't apply. */
  returnPolicyText?: string;
  /** The till that issued it, and its name, so a reprint can say where it came from. */
  terminalId?: string;
  terminalName?: string;
  /** Which optional lines this paper was printed with, as they were at issue. */
  printFlags?: PosPrintFlags;
  /** Which layout it was issued on; a reprint keeps the original format. */
  format: PrintFormat;
  printedAt?: string;
  printCount: number;
};

/**
 * A sale parked at the counter. It keeps the lines and the cashier, because a
 * held sale is money waiting on the shop floor, not a UI state: the customer
 * steps aside and the same basket must come back exactly as it was.
 */
export type PosHold = {
  id: string;
  terminalId: string;
  terminalName: string;
  /** Short number the cashier calls out to recall it. */
  number: number;
  at: string;
  cashierName: string;
  customerName: string;
  lines: CartLine[];
};

/** The actions a counter is audited for. */
export type PosAuditKind =
  | "shift-open"
  | "shift-close"
  | "cash-in"
  | "cash-out"
  | "sale"
  | "void"
  | "hold"
  | "resume"
  | "operator"
  | "config"
  | "reprint";

/**
 * One line of the counter's own log. Cash handling is the part of a shop where
 * money can leave without a matching sale, so every shift, drawer move, void,
 * override and configuration change is recorded against a person and a time.
 * Append-only by convention: an entry is never edited, only added.
 */
export type PosAuditEvent = {
  id: string;
  at: string;
  terminalId: string;
  terminalName: string;
  kind: PosAuditKind;
  /** Who did it. "POS setup" for a configuration change made from the back office. */
  actor: string;
  amount?: number;
  /** Receipt number, shift id or field name, so an entry can be traced. */
  reference?: string;
  detail: string;
};

/** One raw material line of a recipe: how much of it a batch consumes. */
export type RecipeComponent = {
  productId: string;
  productName: string;
  /** The material's own unit, so "2.5 kg" never reads as "2.5 of anything". */
  unitName: string;
  quantity: number;
};

/** A bill of materials: what goes into making one batch of a product. */
export type RecipeRow = {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  /** Unit the finished product is counted in: piece, carton, … */
  unitName: string;
  /** Units of the finished product one batch yields. */
  yieldQuantity: number;
  components: RecipeComponent[];
  /** Material cost of one finished unit, derived from component costs. */
  cost: number;
  status: "active" | "inactive";
};

export type ProductionOrder = {
  id: string;
  reference: string;
  at: string;
  productId: string;
  productName: string;
  sku: string;
  /** Unit the output is counted in; the finished product's own. */
  unitName: string;
  /** Good units that enter stock. */
  quantity: number;
  /** Finished units lost in the batch. Materials are still consumed for them. */
  wastage: number;
  /** Warehouse the raw materials are drawn from. */
  fromBranchId: string;
  fromBranchName: string;
  /** Warehouse the finished goods are saved into. */
  toBranchId: string;
  toBranchName: string;
  /** Estimated material cost for the whole batch, wastage included. */
  cost: number;
  status: "draft" | "in_progress" | "completed" | "cancelled";
  staffName: string;
  notes?: string;
};
