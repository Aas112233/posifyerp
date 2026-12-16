import {
  LayoutDashboard,
  ScanBarcode,
  BarChart3,
  Receipt,
  ScrollText,
  Undo2,
  Vault,
  Package,
  ListTree,
  Tags,
  BadgePercent,
  Scale,
  Layers,
  Warehouse,
  SlidersHorizontal,
  ArrowLeftRight,
  History,
  ClipboardList,
  TriangleAlert,
  FileBox,
  Factory,
  CookingPot,
  Boxes,
  ShoppingCart,
  FileText,
  HandCoins,
  Gift,
  Landmark,
  BookOpen,
  BookText,
  Building2,
  ShieldCheck,
  CalendarCheck,
  PiggyBank,
  CreditCard,
  ListChecks,
  Contact,
  Users,
  Filter,
  ListTodo,
  Megaphone,
  Send,
  MessageSquareText,
  TicketPercent,
  Truck,
  Briefcase,
  IdCard,
  Clock,
  CalendarDays,
  CalendarOff,
  Banknote,
  Wallet,
  ClipboardCheck,
  Award,
  UserPlus,
  ReceiptText,
  Percent,
  Settings,
  type LucideIcon,
} from "lucide-react";

export type NavItem = {
  key: string;
  title: string;
  href: string;
  icon: LucideIcon;
  items?: NavItem[];
  badge?: string;
};

export type NavGroup = {
  key: string;
  title: string;
  items: NavItem[];
};

/** A navigable leaf page, flattened out of the nested navigation tree. */
export type NavDestination = {
  key: string;
  title: string;
  href: string;
  icon: LucideIcon;
  group: string;
  /** Titles of the parent items this page lives under, outermost first. */
  trail: string[];
};

export function isActivePath(pathname: string, href: string) {
  if (href === "/dashboard") return pathname === "/dashboard" || pathname === "/";
  return pathname === href || pathname.startsWith(href + "/");
}

/** Every leaf page in the navigation tree, in sidebar order. */
export function flattenNavigation(groups: NavGroup[] = navigation): NavDestination[] {
  const out: NavDestination[] = [];
  const walk = (items: NavItem[], group: NavGroup, trail: string[]) => {
    for (const item of items) {
      if (item.items?.length) walk(item.items, group, [...trail, item.title]);
      else out.push({ key: `${group.key}:${[...trail, item.key].join(".")}`, title: item.title, href: item.href, icon: item.icon, group: group.title, trail });
    }
  };
  for (const group of groups) walk(group.items, group, []);
  return out;
}

export const navigation: NavGroup[] = [
  {
    key: "main",
    title: "Main",
    items: [
      { key: "dashboard", title: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
      { key: "pos", title: "POS", href: "/pos", icon: ScanBarcode },
      { key: "posSetup", title: "POS setup", href: "/pos/setup", icon: Settings },
      { key: "reports", title: "Reports", href: "/reports", icon: BarChart3 },
    ],
  },
  {
    key: "operations",
    title: "Operations",
    items: [
      {
        key: "sales",
        title: "Sales",
        href: "/sales",
        icon: Receipt,
        items: [
          { key: "allSales", title: "All Sales", href: "/sales", icon: Receipt },
          { key: "quotations", title: "Quotations", href: "/sales/quotations", icon: ScrollText },
          { key: "returns", title: "Returns", href: "/sales/returns", icon: Undo2 },
          { key: "registerSessions", title: "Register Sessions", href: "/sales/register-sessions", icon: Vault },
          { key: "tillReports", title: "Till Reports", href: "/sales/reports", icon: BarChart3 },
        ],
      },
      {
        key: "products",
        title: "Products",
        href: "/products",
        icon: Package,
        items: [
          { key: "allProducts", title: "All Products", href: "/products", icon: Package },
          { key: "categories", title: "Categories", href: "/products/categories", icon: ListTree },
          { key: "brands", title: "Brands", href: "/products/brands", icon: Tags },
          { key: "units", title: "Units", href: "/products/units", icon: Scale },
          { key: "priceChannels", title: "Price Channels", href: "/products/price-channels", icon: BadgePercent },
          { key: "optionTemplates", title: "Option Templates", href: "/products/options", icon: Layers },
        ],
      },
      {
        key: "inventory",
        title: "Inventory",
        href: "/inventory",
        icon: Warehouse,
        items: [
          { key: "stock", title: "Stock", href: "/inventory", icon: Warehouse },
          { key: "warehouses", title: "Warehouses", href: "/inventory/warehouses", icon: Building2 },
          { key: "adjustments", title: "Adjustments", href: "/inventory/adjustments", icon: SlidersHorizontal },
          { key: "transfers", title: "Transfers", href: "/inventory/transfers", icon: ArrowLeftRight },
          { key: "transferRequests", title: "Transfer Requests", href: "/inventory/requests", icon: ArrowLeftRight },
          { key: "stockCounts", title: "Stock Counts", href: "/inventory/counts", icon: ClipboardList },
          { key: "movements", title: "Movements", href: "/inventory/movements", icon: History },
          { key: "lowStock", title: "Low Stock", href: "/inventory/low-stock", icon: TriangleAlert, badge: "12" },
          { key: "openingStock", title: "Opening Stock", href: "/inventory/opening", icon: FileBox },
        ],
      },
      {
        key: "production",
        title: "Production",
        href: "/production",
        icon: Factory,
        items: [
          { key: "productionOrders", title: "Production Orders", href: "/production", icon: Factory },
          { key: "batches", title: "Batches", href: "/production/batches", icon: Boxes },
          { key: "recipes", title: "Recipes", href: "/production/recipes", icon: CookingPot },
          { key: "rawMaterials", title: "Raw Materials", href: "/production/raw-materials", icon: Boxes },
        ],
      },
      {
        key: "purchases",
        title: "Purchases",
        href: "/purchases/orders",
        icon: ShoppingCart,
        items: [
          { key: "purchaseOrders", title: "Purchase Orders", href: "/purchases/orders", icon: ShoppingCart },
          { key: "purchaseInvoices", title: "Purchase Invoices", href: "/purchases/invoices", icon: ReceiptText },
          { key: "supplierBills", title: "Supplier Bills", href: "/purchases/bills", icon: FileText },
          { key: "supplierPayments", title: "Supplier Payments", href: "/purchases/payments", icon: HandCoins },
          { key: "purchaseReturns", title: "Purchase Returns", href: "/purchases/returns", icon: Undo2 },
        ],
      },
      { key: "giftCards", title: "Gift Cards", href: "/gift-cards", icon: Gift },
      { key: "loyalty", title: "Loyalty", href: "/loyalty", icon: HandCoins },
    ],
  },
  {
    key: "finance",
    title: "Finance",
    items: [
      {
        key: "accounting",
        title: "Accounting",
        href: "/accounting/journals",
        icon: Landmark,
        items: [
          { key: "journals", title: "Journals", href: "/accounting/journals", icon: BookOpen },
          { key: "chartOfAccounts", title: "Chart of Accounts", href: "/accounting/accounts", icon: ListTree },
          { key: "generalLedger", title: "General Ledger", href: "/accounting/ledger", icon: BookText },
          { key: "trialBalance", title: "Trial Balance", href: "/accounting/trial-balance", icon: Scale },
          { key: "fixedAssets", title: "Fixed Assets", href: "/accounting/fixed-assets", icon: Building2 },
          { key: "booksCheck", title: "Books Check", href: "/accounting/reliability", icon: ShieldCheck },
          { key: "fiscalPeriods", title: "Fiscal Periods", href: "/accounting/periods", icon: CalendarCheck },
        ],
      },
      {
        key: "statements",
        title: "Statements",
        href: "/accounting/statements/profit-and-loss",
        icon: BarChart3,
        items: [
          { key: "profitAndLoss", title: "Profit & Loss", href: "/accounting/statements/profit-and-loss", icon: FileText },
          { key: "balanceSheet", title: "Balance Sheet", href: "/accounting/statements/balance-sheet", icon: Scale },
          { key: "cashFlow", title: "Cash Flow", href: "/accounting/statements/cash-flow", icon: ArrowLeftRight },
          { key: "changesInEquity", title: "Changes in Equity", href: "/accounting/statements/changes-in-equity", icon: PiggyBank },
          { key: "cashBook", title: "Cash Book", href: "/accounting/statements/cash-book", icon: Vault },
          { key: "expensesByCategory", title: "Expenses by Category", href: "/accounting/statements/expenses", icon: Receipt },
          { key: "taxReport", title: "Tax Report", href: "/accounting/statements/tax", icon: Percent },
        ],
      },
      {
        key: "moneyInOut",
        title: "Money in and out",
        href: "/accounting/receipts",
        icon: CreditCard,
        items: [
          { key: "customerReceipts", title: "Customer Receipts", href: "/accounting/receipts", icon: HandCoins },
          { key: "expenses", title: "Expenses", href: "/accounting/expenses", icon: Receipt },
          { key: "cashBank", title: "Cash & Bank", href: "/accounting/cash-bank", icon: Vault },
          { key: "paymentTypes", title: "Payment types", href: "/accounting/payment-types", icon: Wallet },
          { key: "vatTypes", title: "VAT types", href: "/accounting/vat", icon: Percent },
          { key: "bankReconciliation", title: "Bank Reconciliation", href: "/accounting/bank-reconciliation", icon: ListChecks },
          { key: "ownerLoans", title: "Owner Loans", href: "/accounting/owner-loans", icon: Landmark },
          { key: "receivables", title: "Receivables", href: "/accounting/receivables", icon: Contact },
          { key: "payables", title: "Payables", href: "/accounting/payables", icon: Truck },
        ],
      },
    ],
  },
  {
    key: "people",
    title: "People",
    items: [
      {
        key: "customers",
        title: "Customers",
        href: "/customers",
        icon: Contact,
        items: [
          { key: "allCustomers", title: "All Customers", href: "/customers", icon: Contact },
          { key: "customerGroups", title: "Customer Groups", href: "/customers/groups", icon: Users },
          { key: "customerSegments", title: "Customer Segments", href: "/customers/segments", icon: Filter },
          { key: "customerFollowUps", title: "Follow-ups", href: "/customers/follow-ups", icon: ListTodo },
        ],
      },
      {
        key: "marketing",
        title: "Marketing",
        href: "/marketing/campaigns",
        icon: Megaphone,
        items: [
          { key: "marketingCampaigns", title: "Campaigns", href: "/marketing/campaigns", icon: Send },
          { key: "marketingTemplates", title: "Templates", href: "/marketing/templates", icon: MessageSquareText },
          { key: "marketingCoupons", title: "Coupons", href: "/marketing/coupons", icon: TicketPercent },
          { key: "marketingPromotions", title: "Promotions", href: "/marketing/promotions", icon: BadgePercent },
        ],
      },
      { key: "suppliers", title: "Suppliers", href: "/suppliers", icon: Truck },
      {
        key: "hr",
        title: "HR",
        href: "/hr/employees",
        icon: Briefcase,
        items: [
          { key: "hrEmployees", title: "Employees", href: "/hr/employees", icon: IdCard },
          { key: "hrAttendance", title: "Attendance", href: "/hr/attendance", icon: Clock },
          { key: "hrRoster", title: "Roster", href: "/hr/roster", icon: CalendarDays },
          { key: "hrLeave", title: "Leave", href: "/hr/leave", icon: CalendarOff },
          { key: "hrPayroll", title: "Payroll", href: "/hr/payroll", icon: Banknote },
          { key: "hrApprovals", title: "Approvals", href: "/hr/approvals", icon: ClipboardCheck },
          { key: "hrPerformance", title: "Performance", href: "/hr/performance", icon: Award },
          { key: "hrRecruitment", title: "Recruitment", href: "/hr/recruitment", icon: UserPlus },
          { key: "hrClaims", title: "Claims", href: "/hr/claims", icon: ReceiptText },
        ],
      },
    ],
  },
  {
    key: "admin",
    title: "Administration",
    items: [
      { key: "team", title: "Staff", href: "/staff", icon: Users },
      { key: "roles", title: "Roles", href: "/staff/roles", icon: ShieldCheck },
      { key: "activityLog", title: "Activity log", href: "/staff/activity", icon: History },
      { key: "settings", title: "Settings", href: "/settings/general", icon: Settings },
    ],
  },
];
