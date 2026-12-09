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
  abbreviation: string;
};

// Sub-records edited on the product form's tabs. They ride along on the product
// for now because the store is in memory; each maps to its own table (with
// product_id) once the backend lands — schema.sql has no counterpart yet.
export type ProductUnit = {
  unitName: string;
  unitCode: string;
  barcode: string;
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

export type ProductThreshold = {
  unitName: string;
  min: number;
  max: number;
  reorderAlert: number;
};

export type ProductTax = {
  category: string;
  rate: number;
  inclusive: boolean;
  exempt: boolean;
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
};

export type StockItem = {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  branchId: string;
  branchName: string;
  onHand: number;
  reserved: number;
  incoming: number;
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

export type Customer = {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  groupName: string;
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
  status: "completed" | "voided" | "returned" | "part_returned" | "due";
  /** The counter that took the money, so a void knows which drawer to reverse. */
  terminalId?: string;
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
  tax?: number;
  dueAt?: string;
  notes?: string;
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
  quantity: number;
  unitPrice: number;
  /** Money taken off this line, not a percentage. */
  discount: number;
  lineTotal: number;
};

export type PurchaseOrder = {
  id: string;
  orderNo: string;
  supplierName: string;
  branchName: string;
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
  tax?: number;
  freight?: number;
  dueAt?: string;
  notes?: string;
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
  tax?: number;
  freight?: number;
  paid: number;
  status: "open" | "part_paid" | "paid";
  notes?: string;
};

/** App-wide preferences. One row; Settings → General edits the currency. */
export type AppSettings = {
  id: string;
  /** ISO 4217 code — "USD", "EUR", "KES"… every formatter reads it. */
  currency: string;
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
  /** QTN-2026-0412 keeps the year in the middle; off gives QTN-0412. */
  useYear: boolean;
  /** 4 -> 0412. */
  padding: number;
  /** Column heading on documents: VAT, GST, Sales tax… */
  taxLabel: string;
  defaultTaxRate: number;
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

export type GiftCardRow = {
  id: string;
  code: string;
  balance: number;
  issuedTo: string;
  status: string;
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
