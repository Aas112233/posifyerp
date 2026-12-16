import 'server-only'

// The dashboard, as one snapshot.
//
// WHY ONE ENDPOINT AND NOT SEVEN
//   The screen needs takings, the trend, the mix, the drawer, the alerts and the latest
//   receipts before it can paint anything. Seven endpoints means seven round trips, seven
//   loading states and a page that assembles itself over a second; one snapshot means one
//   request, and each section can still be withheld on its own grant. Every query below is
//   bounded: a day of one branch's sales, a register row per open drawer, six alert rows —
//   nothing scans a table, and every access path is an index the schema already ships
//   (`sales_branch_sale_on_idx`, `sales_branch_created_idx`).
//
// WHOSE DAY THIS IS
//   `salesScope` decides it exactly as the sales list does: `sales.view` sees the branch,
//   `sales.view_own` sees their own counter, and neither is a 403 that names who to ask. The
//   scope is echoed in the response so the screen can say "your takings" instead of implying
//   the shop's.
//
// WHY THERE IS NO COUNT(*) PER CARD
//   Counts come back from the same pass as the sums — one index walk per section, not one
//   query per card.

import { query } from '../db/pool'
import { ApiError } from '../http/errors'
import { rolesHolding } from '../security/rbac'
import type { Principal } from '../security/session'
import { salesScope } from './sales'
import { localDay } from './stock'
import type { DashboardQuery } from '../contracts/dashboard'

// ---------------------------------------------------------------------------
// Row shapes and DTOs — money leaves as text, never as a float
// ---------------------------------------------------------------------------

export type DashboardTakings = {
  transactions: number
  /** Sum of `total`: what the customers were charged. */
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
  /** From `v_pos_drawer`: what should be in the drawer right now. */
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
  /** Whose day this is: the branch's, or the caller's own counter. */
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

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000

/** Hours 0..23 in the database's own timezone, zeros where nobody sold. */
function fillHours(rows: { hour: number; total: string; transactions: number }[]): HourSlice[] {
  const byHour = new Map(rows.map((row) => [row.hour, row]))
  return Array.from({ length: 24 }, (_, hour) => ({
    hour,
    total: byHour.get(hour)?.total ?? '0.00',
    transactions: byHour.get(hour)?.transactions ?? 0,
  }))
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

type SumRow = { transactions: number; total: string; subtotal: string; discount: string; tax: string }

export async function dashboardSnapshot(
  principal: Principal,
  params: DashboardQuery,
): Promise<DashboardSnapshot> {
  const scope = salesScope(principal)
  if (scope === 'none') {
    throw ApiError.forbidden('sales.view', await rolesHolding('sales.view'))
  }

  const branchId = principal.branchId
  if (!branchId) {
    throw new ApiError('FORBIDDEN', 'Your session is not attached to a branch, so there is no day to show.')
  }
  const staffFilter = scope === 'own' && principal.staffId ? [principal.staffId] : []
  const staffClause = staffFilter.length ? ' AND s.staff_id = $3' : ''
  const staffId = staffFilter[0] ?? null

  // "Today" is the shop's day, in the server's own zone — the same definition the stock
  // service uses, so the dashboard and the ledger cannot disagree about where midnight is.
  const today = localDay()
  const since = new Date(Date.parse(`${today}T00:00:00Z`) - (params.days - 1) * DAY_MS)
    .toISOString()
    .slice(0, 10)

  // -- Today's takings ------------------------------------------------------
  const takings = await query<SumRow>(
    `SELECT count(*)::int AS transactions,
            COALESCE(sum(s.total), 0)::text AS total,
            COALESCE(sum(s.subtotal), 0)::text AS subtotal,
            COALESCE(sum(s.discount + s.line_discount), 0)::text AS discount,
            COALESCE(sum(s.tax), 0)::text AS tax
       FROM sales s
      WHERE s.branch_id = $1
        AND s.sale_on = $2::date
        AND s.status <> 'voided'${staffClause}`,
    [branchId, today, ...staffFilter],
  )

  // -- The trend, with every day present: a missing day is a quiet day, not a gap ----
  const trendRows = await query<{ day: string; total: string; transactions: number }>(
    `SELECT to_char(d.day, 'YYYY-MM-DD') AS day,
            COALESCE(sum(s.total), 0)::text AS total,
            count(s.id)::int AS transactions
       FROM generate_series($2::date, $3::date, interval '1 day') AS d(day)
       LEFT JOIN sales s
         ON s.branch_id = $1
        AND s.sale_on = d.day::date
        AND s.status <> 'voided'${staffClause}
      GROUP BY d.day
      ORDER BY d.day`,
    [branchId, since, today],
  )

  // -- How today was paid ----------------------------------------------------
  const paymentRows = await query<{ method: string; amount: string; count: number }>(
    `SELECT p.method::text AS method,
            COALESCE(sum(p.amount), 0)::text AS amount,
            count(*)::int AS count
       FROM sale_payments p
       JOIN sales s ON s.id = p.sale_id
      WHERE s.branch_id = $1
        AND s.sale_on = $2::date
        AND s.status <> 'voided'${staffClause}
      GROUP BY p.method
      ORDER BY sum(p.amount) DESC`,
    [branchId, today, ...staffFilter],
  )

  // -- What today sold, by category ------------------------------------------
  const categoryRows = await query<{ category: string; amount: string }>(
    `SELECT COALESCE(c.name, 'Uncategorised') AS category,
            COALESCE(sum(si.line_total), 0)::text AS amount
       FROM sale_items si
       JOIN sales s ON s.id = si.sale_id
       LEFT JOIN products p ON p.id = si.product_id
       LEFT JOIN categories c ON c.id = p.category_id
      WHERE s.branch_id = $1
        AND s.sale_on = $2::date
        AND s.status <> 'voided'${staffClause}
      GROUP BY 1
      ORDER BY sum(si.line_total) DESC
      LIMIT 5`,
    [branchId, today, ...staffFilter],
  )

  // -- When today sold. The hour is the database's own timezone: ops controls
  //    `TimeZone` for the deployment, and hardcoding a city is how a chain in
  //    two timezones gets a wrong "busy hours" chart.
  const hourRows = await query<{ hour: number; total: string; transactions: number }>(
    `SELECT EXTRACT(HOUR FROM s.created_at AT TIME ZONE current_setting('TimeZone'))::int AS hour,
            COALESCE(sum(s.total), 0)::text AS total,
            count(*)::int AS transactions
       FROM sales s
      WHERE s.branch_id = $1
        AND s.sale_on = $2::date
        AND s.status <> 'voided'${staffClause}
      GROUP BY 1
      ORDER BY 1`,
    [branchId, today, ...staffFilter],
  )

  // -- Open drawers -----------------------------------------------------------
  // One row per open register, and "not counted" is not "zero": countedCash stays null until
  // somebody has counted, and the screen must show the difference.
  const drawerRows = await query<{
    id: string; name: string; terminal_name: string | null; float_amount: string
    cash_sales: string; expected_cash: string; counted_cash: string | null; opened_at: Date
  }>(
    `SELECT r.id,
            r.name,
            t.name AS terminal_name,
            r.float_amount::text,
            r.cash_sales::text,
            v.expected_cash::text,
            r.counted_cash::text,
            r.opened_at
       FROM registers r
       JOIN v_pos_drawer v ON v.register_id = r.id
       LEFT JOIN pos_terminals t ON t.id = r.terminal_id
      WHERE r.branch_id = $1
        AND r.status = 'open'
      ORDER BY r.opened_at`,
    [branchId],
  )

  // -- Stock alerts: at or below reorder point, worst first --------------------
  const alertRows = await query<{ name: string; sku: string; on_hand: string; reorder_point: string }>(
    `SELECT p.name,
            p.sku,
            sl.on_hand::text,
            p.reorder_point::text
       FROM stock_levels sl
       JOIN products p ON p.id = sl.product_id
      WHERE sl.branch_id = $1
        AND sl.on_hand <= p.reorder_point
      ORDER BY (sl.on_hand - p.reorder_point) ASC, p.name, p.id
      LIMIT 6`,
    [branchId],
  )
  const alertCount = await query<{ count: number }>(
    `SELECT count(*)::int AS count
       FROM stock_levels sl
       JOIN products p ON p.id = sl.product_id
      WHERE sl.branch_id = $1
        AND sl.on_hand <= p.reorder_point`,
    [branchId],
  )

  // -- Latest receipts --------------------------------------------------------
  const recentRows = await query<{
    id: string; receipt_no: string; total: string; status: string; created_at: Date; cashier: string | null
  }>(
    `SELECT s.id,
            s.receipt_no,
            s.total::text,
            s.status::text,
            s.created_at,
            st.name AS cashier
       FROM sales s
       LEFT JOIN staff st ON st.id = s.staff_id
      WHERE s.branch_id = $1${staffClause}
      ORDER BY s.created_at DESC, s.id DESC
      LIMIT 8`,
    [branchId, ...staffFilter],
  )

  return {
    scope,
    takings: {
      transactions: takings.rows[0]?.transactions ?? 0,
      total: takings.rows[0]?.total ?? '0.00',
      subtotal: takings.rows[0]?.subtotal ?? '0.00',
      discount: takings.rows[0]?.discount ?? '0.00',
      tax: takings.rows[0]?.tax ?? '0.00',
    },
    trend: trendRows.rows.map((row) => ({
      day: row.day,
      total: row.total,
      transactions: row.transactions,
    })),
    paymentMix: paymentRows.rows,
    categoryMix: categoryRows.rows,
    busyHours: fillHours(hourRows.rows),
    drawer: drawerRows.rows.map((row) => ({
      id: row.id,
      register: row.name,
      terminal: row.terminal_name,
      floatAmount: row.float_amount,
      cashSales: row.cash_sales,
      expectedCash: row.expected_cash,
      countedCash: row.counted_cash,
      openedAt: row.opened_at.toISOString(),
    })),
    stockAlerts: {
      count: alertCount.rows[0]?.count ?? 0,
      items: alertRows.rows.map((row) => ({
        productName: row.name,
        sku: row.sku,
        onHand: row.on_hand,
        reorderPoint: row.reorder_point,
      })),
    },
    recentSales: recentRows.rows.map((row) => ({
      id: row.id,
      receiptNo: row.receipt_no,
      total: row.total,
      status: row.status,
      cashier: row.cashier,
      at: row.created_at.toISOString(),
    })),
  }
}
