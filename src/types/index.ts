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
};

export type StockMovement = {
  id: string;
  at: string;
  type: "sale" | "purchase" | "adjustment" | "transfer_in" | "transfer_out" | "return";
  productName: string;
  sku: string;
  quantity: number;
  branchName: string;
  reference: string;
  staffName: string;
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
};

export type SaleItem = {
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  total: number;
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
};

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
};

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
