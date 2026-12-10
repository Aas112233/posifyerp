import 'server-only'

import { query } from '../db/pool'
import { localDay } from '@/lib/dates'
import { ApiError } from '../http/errors'
import type { Principal } from '../security/session'

/**
 * One trading day at one branch: what was sold, how it was paid for, what came back, and what every
 * drawer should contain.
 *
 * IT REPORTS, IT DOES NOT CLOSE THE DAY. Nothing here marks a date finished and no row becomes
 * read-only because this ran. A real day-close is a decision with consequences — can a receipt be
 * entered against yesterday at 00:04, and who may do it — and it needs its own table recording who
 * closed what, when, against which figures. Deciding that inside a reporting endpoint is how a shop
 * ends up unable to fix a mis-keyed sale because an endpoint declared the day over. So the response
 * says `locked: false`, and the close is its own change once the owner says what it should mean.
 *
 * Every figure is summed by Postgres and returned as text. No `reduce` over money appears here.
 */

const BRANCH = `
  SELECT id, name, city FROM branches WHERE id = $1::uuid`

const HEADING = `
  SELECT count(*)::int AS sales,
         COALESCE(sum(subtotal), 0)::text AS gross,
         -- Added here rather than in the caller: two money columns summed in JavaScript would be
         -- the one place in this file where a float touches a figure the shop prints.
         COALESCE(sum(discount + line_discount), 0)::text AS discounts,
         COALESCE(sum(tax), 0)::text AS tax,
         COALESCE(sum(total), 0)::text AS net,
         COALESCE(round(avg(total), 2), 0)::text AS average
    FROM sales
   WHERE branch_id = $1::uuid AND sale_on = $2::date AND status = 'completed'`

const REVERSALS = `
  SELECT COALESCE(max(voids), 0)::int AS voids,
         COALESCE(max(void_amount), 0)::text AS "voidAmount",
         COALESCE(max(returns), 0)::int AS returns,
         COALESCE(max(return_amount), 0)::text AS "returnAmount",
         COALESCE(max(unstocked), 0)::text AS unstocked
    FROM (
          SELECT count(*)::int AS voids, sum(total) AS void_amount,
                 NULL::int AS returns, NULL::numeric AS return_amount, NULL::numeric AS unstocked
            FROM sales
           WHERE branch_id = $1::uuid AND status = 'voided' AND voided_at::date = $2::date

          UNION ALL

          SELECT NULL, NULL,
                 count(*)::int, sum(amount), sum(amount) FILTER (WHERE NOT restocked)
             FROM sale_returns sr
             JOIN sales s ON s.id = sr.sale_id
            -- The business date, not the timestamp: a refund keyed in at 00:07 for goods that came
             -- back last evening belongs to the evening, and returned_on is where the return itself
            -- says so. Counting on created_at would put the money on a day the drawer never saw it.
            WHERE s.branch_id = $1::uuid AND sr.returned_on = $2::date
         ) parts`

const TENDERS = `
  SELECT sp.method::text AS method,
         count(*)::int AS count,
         COALESCE(sum(sp.amount), 0)::text AS amount
    FROM sale_payments sp
    JOIN sales s ON s.id = sp.sale_id
   WHERE s.branch_id = $1::uuid AND s.sale_on = $2::date AND s.status = 'completed'
   GROUP BY sp.method
   ORDER BY amount DESC, method`

/**
 * Every shift that opened on the day.
 *
 * `expectedCash` is read from `v_pos_drawer` while the shift is open — that view is the only
 * statement of what a drawer should hold — and from the figure the close wrote once it is shut.
 * `countedCash` stays null until somebody counts the drawer: over, short and "not counted yet" are
 * three different answers and a report that collapses them lies.
 */
const SHIFTS = `
  SELECT r.id AS "registerId",
         t.id AS "terminalId",
         t.name AS "terminalName",
         r.name AS "registerName",
         r.status,
         r.opened_at AS "openedAt",
         r.closed_at AS "closedAt",
         r.float_amount::text AS "floatAmount",
         r.cash_sales::text AS "cashSales",
         COALESCE(d.expected_cash, r.expected_cash)::text AS "expectedCash",
         r.counted_cash::text AS "countedCash",
         CASE
           WHEN r.status = 'open' THEN NULL
           ELSE round(r.counted_cash - COALESCE(r.expected_cash, r.float_amount), 2)::text
         END AS variance,
         COALESCE(m.cash_in, 0)::text AS "cashIn",
         COALESCE(m.cash_out, 0)::text AS "cashOut"
    FROM registers r
    JOIN pos_terminals t ON t.id = r.terminal_id
    LEFT JOIN v_pos_drawer d ON d.register_id = r.id
    LEFT JOIN LATERAL (
      SELECT COALESCE(sum(cm.amount) FILTER (WHERE cm.kind = 'in'), 0) AS cash_in,
             COALESCE(sum(cm.amount) FILTER (WHERE cm.kind = 'out'), 0) AS cash_out
        FROM cash_movements cm
       WHERE cm.register_id = r.id
    ) m ON TRUE
   WHERE r.branch_id = $1::uuid AND r.opened_at::date = $2::date
   ORDER BY t.name, r.opened_at`

export type TillReport = {
  date: string
  locked: false
  branch: { id: string; name: string; city: string | null }
  sales: {
    count: number
    gross: string
    discounts: string
    tax: string
    net: string
    average: string
    voids: number
    voidAmount: string
    returns: number
    returnAmount: string
    /** Refunded without going back on the shelf: damaged, opened, unfit. */
    unstockedAmount: string
  }
  tenders: { method: string; count: number; amount: string }[]
  shifts: {
    registerId: string
    terminalId: string
    terminalName: string
    registerName: string
    status: string
    openedAt: string
    closedAt: string | null
    floatAmount: string
    cashSales: string
    expectedCash: string | null
    countedCash: string | null
    variance: string | null
    cashIn: string
    cashOut: string
  }[]
}

type HeadingRow = {
  sales: number
  gross: string
  discounts: string
  tax: string
  net: string
  average: string
}

type ReversalRow = {
  voids: number
  voidAmount: string
  returns: number
  returnAmount: string
  unstocked: string
}

type TenderRow = { method: string; count: number; amount: string }

type ShiftRow = {
  registerId: string
  terminalId: string
  terminalName: string
  registerName: string
  status: string
  openedAt: Date
  closedAt: Date | null
  floatAmount: string
  cashSales: string
  expectedCash: string | null
  countedCash: string | null
  variance: string | null
  cashIn: string
  cashOut: string
}

/** `sale_on` is a date column, so the parameter has to be one. Anything else is refused here. */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

export async function tillReport(principal: Principal, requested?: string): Promise<TillReport> {
  if (requested !== undefined && !DATE_ONLY.test(requested)) {
    throw new ApiError('VALIDATION_ERROR', 'Use a date like 2026-12-10.')
  }

  // The shop's clock, not the database's. `sales.sale_on` is written from `localDay()` in the sale
  // service, so a report dated from Postgres' `current_date` is answering "what happened on the day
  // the DBA's server thinks it is" — the same word meaning two things in one query path. On one
  // machine, in one timezone, they agree and nothing shows the difference; move the database to UTC
  // and every sale after 21:00 local lands on a report that reads as an empty trading day.
  //
  // The timestamp columns below (`voided_at`, `created_at`, `opened_at`) are still cast to a date by
  // Postgres and so still follow the session timezone. That is a narrower version of the same
  // problem, and it is a decision about the schema rather than a line here.
  const day = requested ?? localDay()

  const branch = await query<{ id: string; name: string; city: string | null }>(BRANCH, [principal.branchId])
  const heading = await query<HeadingRow>(HEADING, [principal.branchId, day])
  const reversals = await query<ReversalRow>(REVERSALS, [principal.branchId, day])
  const tenders = await query<TenderRow>(TENDERS, [principal.branchId, day])
  const shifts = await query<ShiftRow>(SHIFTS, [principal.branchId, day])

  const head = heading.rows[0]
  const rev = reversals.rows[0]

  return {
    date: day,
    locked: false,
    branch: { id: branch.rows[0]?.id ?? principal.branchId, name: branch.rows[0]?.name ?? '', city: branch.rows[0]?.city ?? null },
    sales: {
      count: head?.sales ?? 0,
      gross: head?.gross ?? '0',
      discounts: head?.discounts ?? '0',
      tax: head?.tax ?? '0',
      net: head?.net ?? '0',
      average: head?.average ?? '0',
      voids: rev?.voids ?? 0,
      voidAmount: rev?.voidAmount ?? '0',
      returns: rev?.returns ?? 0,
      returnAmount: rev?.returnAmount ?? '0',
      unstockedAmount: rev?.unstocked ?? '0',
    },
    tenders: tenders.rows,
    shifts: shifts.rows.map((row) => ({
      registerId: row.registerId,
      terminalId: row.terminalId,
      terminalName: row.terminalName,
      registerName: row.registerName,
      status: row.status,
      openedAt: row.openedAt.toISOString(),
      closedAt: row.closedAt ? row.closedAt.toISOString() : null,
      floatAmount: row.floatAmount,
      cashSales: row.cashSales,
      expectedCash: row.expectedCash,
      countedCash: row.countedCash,
      variance: row.variance,
      cashIn: row.cashIn,
      cashOut: row.cashOut,
    })),
  }
}
