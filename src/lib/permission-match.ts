// The permission matcher, shared by the client hints and the server's refusals.
//
// WHY THIS IS ITS OWN FILE WITH NO IMPORTS
//   The rule lives in two places in one application: the browser uses it to hide
//   a button, the server uses it to refuse the request that button would have
//   made. The moment those two disagree, a cashier sees a control that always
//   fails or, worse, sees nothing while the endpoint is open. So there is one
//   file, it imports nothing, and both sides take their answer from it.
//   `src/lib/permissions.ts` keeps its store-backed helpers and re-exports this;
//   `src/lib/server/security/rbac.ts` asserts with it.
//
// MATCHING IS DELIBERATELY NARROW
//   `*` allows everything. `sales.*` allows anything under `sales.` — the dot is
//   required, so a wildcard covers a namespace and nothing else. Anything else
//   must match exactly. There is no partial-string matching, because
//   `sales.v` matching `sales.view_own` is precisely how a permission leaks.

/** True when the permission list covers `permission`. */
export function listAllows(permissions: readonly string[] | undefined, permission: string): boolean {
  if (!permissions?.length) return false
  return permissions.some((granted) => {
    if (granted === '*') return true
    if (granted === permission) return true
    if (granted.endsWith('.*')) return permission.startsWith(granted.slice(0, -1))
    return false
  })
}

/**
 * The permission strings the backend recognises. A name is used instead of a
 * literal at every call site so a typo is a compile error rather than a rule that
 * silently never matches — which reads as "nobody can do this", the most
 * convincing kind of bug to ship.
 *
 * The values must match the `permissions` rows seeded by
 * `db/migrations/0003_backend_identity.sql`; `scripts/verify-backend.mjs` checks
 * that neither side has an entry the other does not.
 */
export const PERMISSION = {
  dashboardView: 'dashboard.view',
  dashboardTill: 'dashboard.till',
  posAccess: 'pos.access',
  posOverride: 'pos.override',
  salesView: 'sales.view',
  salesViewOwn: 'sales.view_own',
  salesCreate: 'sales.create',
  salesDiscount: 'sales.discount',
  salesVoid: 'sales.void',
  salesVoidOwn: 'sales.void_own',
  salesBackdate: 'sales.backdate',
  salesReturnsCreate: 'sales.returns.create',
  productsView: 'products.view',
  productsManage: 'products.manage',
  inventoryView: 'inventory.view',
  inventoryAdjust: 'inventory.adjust',
  inventoryApprove: 'inventory.approve',
  inventoryBackdate: 'inventory.backdate',
  purchasingView: 'purchasing.view',
  purchasingManage: 'purchasing.manage',
  purchasingReceive: 'purchasing.receive',
  purchasingPay: 'purchasing.pay',
  purchasingBackdate: 'purchasing.backdate',
  accountingView: 'accounting.view',
  accountingPost: 'accounting.post',
  accountingBackdate: 'accounting.backdate',
  accountingClose: 'accounting.close',
  customersView: 'customers.view',
  customersManage: 'customers.manage',
  loyaltyManage: 'loyalty.manage',
  staffView: 'staff.view',
  staffManage: 'staff.manage',
  reportsSales: 'reports.sales',
  reportsInventory: 'reports.inventory',
  reportsFinance: 'reports.finance',
  reportsPurchasing: 'reports.purchasing',
  reportsStaff: 'reports.staff',
  settingsView: 'settings.view',
  settingsManage: 'settings.manage',
} as const

export type PermissionName = (typeof PERMISSION)[keyof typeof PERMISSION]
