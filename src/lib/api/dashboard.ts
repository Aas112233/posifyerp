// The dashboard's window onto /api/v1/dashboard.
//
// One snapshot, one request. The DTOs mirror `src/lib/server/services/dashboard.ts` field for
// field and are repeated rather than imported because that module is `server-only`.
//
// MONEY IS A STRING AND STAYS ONE
//   Every figure here is `numeric(14,2)` in the database and arrives as a decimal string.
//   `formatMoneyString` groups the digits from the string itself, so what the card shows is
//   what the ledger holds. The only numbers in this module are counts and the trend points
//   the sparkline plots — chart geometry, not money.

import { apiRequest, buildQuery } from './client'

export type DashboardTakings = {
  transactions: number
  total: string
  subtotal: string
  discount: string
  tax: string
}

export type TrendPoint = { day: string; total: string; transactions: number }

export type PaymentSlice = { method: string; amount: string; count: number }
export type CategorySlice = { category: string; amount: string }
export type HourSlice = { hour: number; total: string; transactions: number }

export type DrawerState = {
  id: string
  register: string
  terminal: string | null
  floatAmount: string
  cashSales: string
  expectedCash: string
  countedCash: string | null
  openedAt: string
}

export type StockAlert = {
  productName: string
  sku: string
  onHand: string
  reorderPoint: string
}

export type RecentSale = {
  id: string
  receiptNo: string
  total: string
  status: string
  cashier: string | null
  at: string
}

export type DashboardSnapshot = {
  /** `branch` — the caller holds `sales.view`. `own` — only their own counter's numbers. */
  scope: 'branch' | 'own'
  takings: DashboardTakings
  trend: TrendPoint[]
  paymentMix: PaymentSlice[]
  categoryMix: CategorySlice[]
  busyHours: HourSlice[]
  drawer: DrawerState[]
  stockAlerts: { count: number; items: StockAlert[] }
  recentSales: RecentSale[]
}

export async function getDashboardSnapshot(
  params: { days?: number } = {},
  options: { signal?: AbortSignal } = {},
): Promise<DashboardSnapshot> {
  const { data } = await apiRequest<DashboardSnapshot>(
    `/api/v1/dashboard${buildQuery({ days: params.days })}`,
    { signal: options.signal },
  )
  return data
}
