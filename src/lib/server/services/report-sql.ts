import 'server-only'

// The report engine's reads: one hand-written aggregate per catalogue entry.
//
// WHY HAND-WRITTEN SQL PER REPORT RATHER THAN A QUERY BUILDER
//   The deleted engine interpreted the catalogue's measure grammar in JavaScript over an
//   in-memory array of demo rows. The honest version of that is a builder that assembles
//   `SUM(CASE WHEN …)` from the definition, and it would be a second SQL dialect living inside
//   this file — the thing nobody can audit when a figure is wrong by 4 cents. Every statement
//   below is the SQL the report actually runs, with the reason it is shaped that way next to
//   it, which is what `AGENTS.md` asks for and what an auditor sampling a number can read.
//
//   The catalogue stays the presentation contract (labels, formats, order, headline tiles).
//   These functions are the arithmetic. A measure key with no column here is a bug the build
//   will not catch, so `verify:reports` runs all seventeen and compares the money against the
//   ledger the till wrote.
//
// WHERE THE ARITHMETIC HAPPENS
//   In Postgres, always. Every money and quantity column leaves a statement as `::text` — the
//   exact `numeric` the sum produced. JavaScript merges passes, formats and sorts; it never
//   adds a total. The one exception is the derived measures the catalogue declares
//   (`difference`, `ratio`, `share`), which are subtractions and divisions of figures the
//   database already summed, rounded once at display precision in `reports.ts`.
//
// WHY SOME REPORTS RUN TWO OR THREE PASSES
//   Sale-level money (`sales.subtotal`, `.tax`) and line-level money (`sale_items.line_total`)
//   live at different grains. Joining the two and grouping sums the sale's total once per line
//   — the oldest accounting bug there is. So a sale's takings come from `sales`, its units and
//   cost from `sale_items`, and refunds from `sale_returns`, each aggregated at the report's
//   own dimension, then merged on the group's key. Three indexed walks, no double counting.
//
// WHY EVERY STATEMENT CARRIES ITS OWN TOTAL
//   `GROUPING SETS ((dimension), ())` asks for the grand total in the same pass as the groups.
//   It is the difference between one index walk per report and two, and it means the footer a
//   shop owner reads is summed by the same engine as the rows above it rather than added up in
//   a browser from rounded display values.
//
// THE MONEY VOCABULARY, ONCE
//   `net`    — Σ `sales.subtotal`: the tax-exclusive value of what was sold. The till writes
//              `subtotal = round(goods − tax, 2)`, so `net + tax = total` holds on every
//              receipt and on every report built from it.
//   `tax`    — Σ `sales.tax`.
//   `gross`  — Σ (`subtotal` + `discount`): the list value before discounts were taken off.
//   `charged`— Σ `sales.total`: what the customer handed over, VAT included.
//   At the line level the engine has only `sale_items.line_total`, the amount printed on the paper,
//   which includes VAT on a tax-inclusive sale. So a report grouped by product or category scales
//   each line by its own sale's `subtotal / total` (see `LINE_NET`) before summing: the word `net`
//   then means the same thing on every screen, and the products add up to the sales summary instead
//   of exceeding it by the VAT. Where that conversion is impossible the measure is named for what
//   it is instead — the payment-method report answers with `tendered`, because no receipt says how
//   a sale's VAT was split between the card and the cash that paid for it.
//
// WHAT IS DELIBERATELY NOT HERE
//   No valuation the schema cannot support, and no measure whose column does not exist. The
//   demo catalogue advertised a customer's "lifetime spend" and "visits": `customers` has
//   neither column, and computing either means summing a customer's whole history inside a
//   request path. Those two measures were dropped from the receivables report rather than
//   invented. Discounts are read from `sales.discount` alone: the till writes the same figure
//   into `discount` and `line_discount`, so adding the two would count every discount twice.

import { query } from '../db/pool'
import { MAX_REPORT_ROWS } from '../contracts/reports'
import { listAllows } from '@/lib/permission-match'
import { ApiError } from '../http/errors'
import type { Principal } from '../security/session'

// ---------------------------------------------------------------------------
// The shapes the specs speak
// ---------------------------------------------------------------------------

/** One grouped line, or the grand total, as one pass produced it. Values are decimal text. */
export type EngineRow = {
  /** Stable group key: the day, the hour, the row's uuid. Never the label. */
  key: string
  label: string
  /** True on the `GROUPING SETS` total row, which carries no dimension. */
  isTotal: boolean
  values: Record<string, string>
  /** Source rows this pass walked for this group. The engine sums these into `meta.sourceRows`. */
  walked: number
}

export type ReportWindow = { from: string; to: string }

/**
 * What the caller is allowed to see, decided from the session.
 *
 * `branchId === null` means every branch, and only the role carrying `*` gets it — the same
 * rule `services/hr-common.ts` applies to the staff register: an owner's own branch is one
 * branch among several, so an owner who names no branch sees the whole shop.
 *
 * `ownSalesOf` is the sales scope: a member holding `sales.view_own` and not `sales.view`
 * reports on their own counter, and the reports say so rather than quietly showing the branch.
 */
export type ReportScope = {
  branchId: string | null
  ownSalesOf: string | null
}

export type ReportFilters = {
  branch?: string
  staff?: string
  register?: string
  category?: string
  method?: string
  status?: string
}

export type SpecContext = {
  scope: ReportScope
  /** Null on a position report, which has no window to filter by. */
  period: ReportWindow | null
  dimension: string
  filters: ReportFilters
}

export type ReportSpec = {
  /** The one grant that unlocks this report. Named per report so `reports.sales` is not a key to payroll. */
  grant: string
  /** True when the report reads a current position and ignores the period entirely. */
  position?: boolean
  /** Extra words for the footnote, when a figure needs a condition stated to be true. */
  note?: string
  read: (context: SpecContext) => Promise<EngineRow[]>
}

/** A dimension's SQL: `key` is what the rows sort and merge on, `label` is what the paper shows. */
type DimensionSql = { key: string; label: string }

/** The `LIMIT n+1` shape: one row more than the report may return is how truncation is detected. */
const ROW_LIMIT = MAX_REPORT_ROWS + 1

// ---------------------------------------------------------------------------
// Statement plumbing
// ---------------------------------------------------------------------------

/**
 * Positions the `$n` placeholders as a statement is assembled.
 *
 * A report's WHERE clause is a variable number of predicates (a filter present or absent), so
 * hard-coding `$3` in a fragment is how a filter silently binds the wrong value when someone
 * adds a predicate above it. Binding through one counter makes the order structural.
 */
function binder() {
  const values: unknown[] = []
  return {
    values,
    /** Appends the value and returns its placeholder. */
    add(value: unknown): string {
      values.push(value)
      return `$${values.length}`
    },
  }
}

/**
 * The branch predicate.
 *
 * `COALESCE($branch::uuid, column) = column` would be an index-unfriendly tautology, so the
 * clause is written as a NULL test instead: `($1::uuid IS NULL OR column = $1::uuid)`, which
 * the planner can still turn into the index walk when a branch is named.
 */
function branchPredicate(scope: ReportScope, bind: (value: unknown) => string, column: string): string {
  const branch = bind(scope.branchId)
  return `(${branch}::uuid IS NULL OR ${column} = ${branch})`
}

/**
 * How a WHERE list becomes SQL: `WHERE a AND b`, with each caller adding only what applies.
 * `scope.branchId` is null for the owner, and the NULL test above is what makes that mean
 * "every branch" without a second statement string.
 */
function where(clauses: (string | false | null | undefined)[]): string {
  const kept = clauses.filter((clause): clause is string => Boolean(clause))
  return kept.length ? `WHERE ${kept.join(' AND ')}` : ''
}

/** The sales scope: the branch's sales, or one person's own counter. */
function ownSalesPredicate(scope: ReportScope, bind: (value: unknown) => string, alias: string): string {
  return scope.ownSalesOf ? `${alias}.staff_id = ${bind(scope.ownSalesOf)}` : ''
}

/**
 * Reads a pass into `EngineRow`s.
 *
 * `measures` names the columns to carry rather than inferring them from the result: a mapper
 * that copied every column would silently ship `key`, `is_total` and any half-finished
 * expression to the browser as if it were a report figure.
 */
async function runPass(text: string, values: unknown[], measures: string[]): Promise<EngineRow[]> {
  const result = await query<Record<string, unknown>>(text, values)
  return result.rows.map((row) => ({
    key: String(row.key ?? ''),
    label: String(row.label ?? ''),
    isTotal: row.is_total === true,
    walked: Number(row.walked ?? 0),
    values: Object.fromEntries(
      measures.map((measure) => {
        // The catalogue's measure keys are camelCase because the client contract is; Postgres
        // folds an unquoted alias to lowercase. Trying the exact key first and the folded one
        // second is what lets a statement write `AS costValue` and still be read back here.
        const cell = row[measure] ?? row[measure.toLowerCase()]
        // Absent is '0' and not `undefined`: a blank cell in a money column reads as a data
        // entry problem, while a zero says "the shop has none of this", which is a fact.
        return [measure, cell === null || cell === undefined ? '0' : String(cell)]
      }),
    ),
  }))
}

/** Merges passes on the group key. Arithmetic-free on purpose: see the module header. */
export function mergePasses(passes: EngineRow[][]): EngineRow[] {
  const merged = new Map<string, EngineRow>()
  for (const pass of passes) {
    for (const row of pass) {
      const existing = merged.get(row.key)
      if (!existing) {
        merged.set(row.key, { ...row, values: { ...row.values } })
        continue
      }
      // The label and the total flag agree by construction: both passes group by the same
      // expression. The first one seen wins rather than being reconciled.
      Object.assign(existing.values, row.values)
      existing.walked += row.walked
    }
  }
  return [...merged.values()]
}

// ---------------------------------------------------------------------------
// Dimension expressions
// ---------------------------------------------------------------------------

/**
 * Day, week and month, from the day the sale was rung up on — not the moment it was keyed.
 *
 * `sales.sale_on` is the trading day and can be back-dated by a grant that says so;
 * `created_at` is the wall clock of the keystroke. A report grouped by `created_at` would move
 * yesterday's takings into today whenever somebody catches up on paper after close, which is
 * exactly what the back-date columns exist to make visible.
 *
 * The week is `date_trunc('week')`, which is ISO: Monday.
 */
function saleDateDimension(dimension: string, column = 's.sale_on'): DimensionSql {
  const expr =
    dimension === 'day'
      ? `to_char(${column}, 'YYYY-MM-DD')`
      : dimension === 'week'
        ? `to_char(date_trunc('week', ${column})::date, 'YYYY-MM-DD')`
        : dimension === 'month'
          ? `to_char(${column}, 'YYYY-MM')`
          : null
  if (!expr) throw new ApiError('INTERNAL', `Unknown sales period dimension "${dimension}"`)
  return { key: expr, label: expr }
}

/**
 * The hour and weekday a sale happened at.
 *
 * `AT TIME ZONE current_setting('TimeZone')`, the same idiom the dashboard's busy-hours read
 * uses: the deployment owns the zone, and a hard-coded city is how a chain in two timezones
 * gets a staffing chart that is wrong in one of them.
 */
function saleTimeDimension(dimension: string): DimensionSql {
  const local = `s.created_at AT TIME ZONE current_setting('TimeZone')`
  if (dimension === 'hour') {
    return { key: `lpad(EXTRACT(HOUR FROM ${local})::int::text, 2, '0')`, label: `lpad(EXTRACT(HOUR FROM ${local})::int::text, 2, '0') || ':00'` }
  }
  if (dimension === 'weekday') {
    return {
      key: `lpad(EXTRACT(ISODOW FROM ${local})::int::text, 2, '0')`,
      label: `trim(to_char(${local}, 'Day'))`,
    }
  }
  throw new ApiError('INTERNAL', `Unknown sales time dimension "${dimension}"`)
}

/** The quoted literal for a status-ish filter compared against free text (`low`, `open`, `sent`). */
function statusFilter(filters: ReportFilters, bind: (value: unknown) => string, expression: string): string {
  return filters.status ? `${expression} = ${bind(filters.status)}` : ''
}

/**
 * The window predicate over a `date` column.
 *
 * Both bounds are cast `::date` explicitly: an untyped parameter next to a `date` column would
 * be resolved by the session's `DateStyle` on the way in, and "which day is the 1st of March"
 * is not a question a report should be answering from a client's locale.
 */
function windowPredicate(period: ReportWindow | null, bind: (value: unknown) => string, column: string): string {
  if (!period) return ''
  return `${column} BETWEEN ${bind(period.from)}::date AND ${bind(period.to)}::date`
}

/**
 * `GROUP BY GROUPING SETS ((key, label), ())` plus the columns that tell the mapper which row
 * it is looking at. Every statement in this file uses this instead of a second total query.
 *
 * The label is grouped alongside the key because SQL asks for every selected non-aggregate to
 * be grouped, and because grouping the pair — rather than the name alone — is what keeps two
 * products with the same name in two different rows. The key is always an id or a date.
 */
function grouped(dimension: DimensionSql): { select: string; group: string } {
  return {
    select: `${dimension.key} AS key,
             ${dimension.label} AS label,
             GROUPING(${dimension.key}) = 1 AS is_total,
             count(*)::int AS walked`,
    group: `GROUP BY GROUPING SETS ((${dimension.key}, ${dimension.label}), ())`,
  }
}

/**
 * Puts the `GROUPING SETS` total underneath the groups whatever the report's own order is, so
 * a statement that orders by "worst margin first" still ends with the shop's line.
 */
function totalLast(order: string): string {
  return `ORDER BY is_total ASC, ${order}`
}

/**
 * A line's cost at the time it was sold.
 *
 * `sale_items.base_unit_cost` is the per-base-unit cost the till read off the catalogue and
 * froze onto the line, which is why it is multiplied by `quantity_base` and not by `quantity`:
 * a carton of 24 costs 24 × the piece cost. Rows written before that column existed cost
 * nothing in this sum, which understates cost of sales — the report says so rather than
 * quietly filling the gap with today's cost, because a margin built on a price the shop did
 * not pay that day is a margin nobody can defend.
 */
const LINE_COST = `round(sum(round(si.quantity_base * COALESCE(si.base_unit_cost, 0), 2)), 2)::text`

/**
 * One line's share of its own sale's tax-exclusive revenue.
 *
 * `sale_items.line_total` is the amount printed on the paper, so on a tax-inclusive sale it carries
 * the VAT; the vocabulary at the top of this file defines `net` as `Σ sales.subtotal`, which does
 * not. Summing the printed figures and calling the result "Net sales" gave two different numbers
 * under one column heading — the till's revenue on one screen and a larger one on the product
 * screen — which is the failure this project calls the oldest accounting bug.
 *
 * Scaling each line by its own sale's `subtotal / total` strips exactly that sale's VAT share and
 * nothing else, so the sum over every product equals the revenue line of the sales summary rather
 * than exceeding it by the tax. The guard matters: a sale with no total has no line totals either,
 * and without `NULLIF` its lines would leave the sum as NULL and quietly shorten the answer.
 */
const LINE_NET = `COALESCE(si.line_total * s.subtotal / NULLIF(s.total, 0), 0)`

/** The sale-level predicates every sales report shares. */
function saleConditions(
  context: SpecContext,
  bind: (value: unknown) => string,
  options: { dateColumn?: string; alias?: string } = {},
): (string | false)[] {
  const alias = options.alias ?? 's'
  const dateColumn = options.dateColumn ?? `${alias}.sale_on`
  return [
    // A void is a sale that is recorded as not having happened. It keeps its row and its
    // receipt number so the day can be explained, and it is out of every revenue figure.
    `${alias}.status <> 'voided'`,
    windowPredicate(context.period, bind, dateColumn),
    branchPredicate(context.scope, bind, `${alias}.branch_id`),
    ownSalesPredicate(context.scope, bind, alias),
    context.filters.staff ? `${alias}.staff_id = ${bind(context.filters.staff)}::uuid` : '',
    // The `register` filter names a till (`pos_terminals`), which is what the report's register
    // dimension groups by. A drawer session id would be a different question.
    context.filters.register ? `${alias}.terminal_id = ${bind(context.filters.register)}::uuid` : '',
  ]
}

/** The tender filter, expressed as a semi-join so it cannot multiply the sale's money. */
function methodPredicate(filters: ReportFilters, bind: (value: unknown) => string, saleAlias = 's'): string {
  return filters.method
    ? `EXISTS (SELECT 1 FROM sale_payments mp WHERE mp.sale_id = ${saleAlias}.id AND mp.method = ${bind(filters.method)}::payment_method)`
    : ''
}

// ---------------------------------------------------------------------------
// Sales — the six reports over the line of the till
// ---------------------------------------------------------------------------

const salesSummary: ReportSpec = {
  grant: 'reports.sales',
  note: 'Refunds are dated the day the goods came back, so a refund of an older receipt lands here rather than in the week it was sold — and they are counted for the whole branch even when a payment or category filter is set, because a return document carries one amount with no split by tender.',
  async read({ scope, period, dimension, filters }) {
    const dim = saleDateDimension(dimension)
    const refundDim = saleDateDimension(dimension, 'sr.returned_on')

    // -- What was sold, per day/week/month, from the receipts themselves -------------------
    const takings = binder()
    const takingsWhere = where([
      ...saleConditions({ scope, period, dimension, filters }, takings.add),
      methodPredicate(filters, takings.add),
    ])
    const g = grouped(dim)
    const takingsRows = await runPass(
      `SELECT ${g.select},
              count(*)::int AS orders,
              round(sum(s.subtotal), 2)::text AS net,
              round(sum(s.subtotal + s.discount), 2)::text AS gross,
              round(sum(s.discount), 2)::text AS discounts,
              round(sum(s.tax), 2)::text AS tax
         FROM sales s
         ${takingsWhere}
         ${g.group}
         ${totalLast('key ASC')}`,
      takings.values,
      ['orders', 'net', 'gross', 'discounts', 'tax'],
    )

    // -- The units and their cost, which only the lines know -------------------------------
    const lines = binder()
    const linesWhere = where([
      ...saleConditions({ scope, period, dimension, filters }, lines.add),
      methodPredicate(filters, lines.add),
      filters.category ? `p.category_id = ${lines.add(filters.category)}::uuid` : '',
    ])
    const linesRows = await runPass(
      `SELECT ${g.select},
              sum(si.quantity_base)::text AS units,
              ${LINE_COST} AS cost
         FROM sales s
         JOIN sale_items si ON si.sale_id = s.id
         JOIN products p ON p.id = si.product_id
         ${linesWhere}
         ${g.group}
         ${totalLast('key ASC')}`,
      lines.values,
      ['units', 'cost'],
    )

    // -- Money going back, from the return documents ---------------------------------------
    //
    // Only the scope predicates apply here, and that is a decision rather than an oversight. A
    // return document carries one amount and no split of it by tender or by category: splitting
    // it would mean re-deriving the value from `sale_return_lines` and rounding it into a
    // figure the paper never stated. So a refund is never silently *un*counted by a filter, and
    // the note above says which filters the refund column ignores.
    const refunds = binder()
    const refundG = grouped(refundDim)
    const refundsWhere = where([
      `s.status <> 'voided'`,
      windowPredicate(period, refunds.add, 'sr.returned_on'),
      branchPredicate(scope, refunds.add, 's.branch_id'),
      ownSalesPredicate(scope, refunds.add, 's'),
      filters.register ? `s.register_id = ${refunds.add(filters.register)}::uuid` : '',
    ])
    const refundRows = await runPass(
      `SELECT ${refundG.select},
              round(sum(sr.amount), 2)::text AS refunds
         FROM sale_returns sr
         JOIN sales s ON s.id = sr.sale_id
         ${refundsWhere}
         ${refundG.group}
         ${totalLast('key ASC')}`,
      refunds.values,
      ['refunds'],
    )

    return mergePasses([takingsRows, linesRows, refundRows])
  },
}

const salesByProduct: ReportSpec = {
  grant: 'reports.sales',
  note: 'Values are the amounts printed on the receipt. On a tax-inclusive sale that includes its VAT, so this list will not sum to the VAT summary.',
  async read({ scope, period, dimension, filters }) {
    const dimensions: Record<string, DimensionSql> = {
      product: { key: `p.id::text`, label: `p.name` },
      sku: { key: `p.sku`, label: `p.sku` },
      category: { key: `COALESCE(c.id::text, 'uncategorised')`, label: `COALESCE(c.name, 'Uncategorised')` },
    }
    const dim = dimensions[dimension]
    if (!dim) throw new ApiError('INTERNAL', `Unknown sales-by-product dimension "${dimension}"`)

    const bind = binder()
    const g = grouped(dim)
    const clauses = where([
      ...saleConditions({ scope, period, dimension, filters }, bind.add),
      methodPredicate(filters, bind.add),
      filters.category ? `p.category_id = ${bind.add(filters.category)}::uuid` : '',
    ])
    return runPass(
      `SELECT ${g.select},
              sum(si.quantity_base)::text AS units,
              count(DISTINCT si.sale_id)::int AS orders,
              round(sum(${LINE_NET}), 2)::text AS net,
              ${LINE_COST} AS cost
         FROM sales s
         JOIN sale_items si ON si.sale_id = s.id
         JOIN products p ON p.id = si.product_id
         LEFT JOIN categories c ON c.id = p.category_id
         ${clauses}
         ${g.group}
         ${totalLast('net DESC NULLS LAST, label ASC')}`,
      bind.values,
      ['units', 'orders', 'net', 'cost'],
    )
  },
}

const salesByCategory: ReportSpec = {
  grant: 'reports.sales',
  note: 'A product with no category is listed as “Uncategorised” rather than dropped: the money was taken, and a report that loses it is worse than a report with a dull row.',
  async read({ scope, period, dimension, filters }) {
    const dimensions: Record<string, DimensionSql> = {
      category: { key: `COALESCE(c.id::text, 'uncategorised')`, label: `COALESCE(c.name, 'Uncategorised')` },
      product: { key: `p.id::text`, label: `p.name` },
    }
    const dim = dimensions[dimension]
    if (!dim) throw new ApiError('INTERNAL', `Unknown sales-by-category dimension "${dimension}"`)

    const bind = binder()
    const g = grouped(dim)
    const clauses = where([
      ...saleConditions({ scope, period, dimension, filters }, bind.add),
      methodPredicate(filters, bind.add),
      filters.category ? `p.category_id = ${bind.add(filters.category)}::uuid` : '',
    ])
    return runPass(
      `SELECT ${g.select},
              round(sum(${LINE_NET}), 2)::text AS net,
              sum(si.quantity_base)::text AS units,
              ${LINE_COST} AS cost
         FROM sales s
         JOIN sale_items si ON si.sale_id = s.id
         JOIN products p ON p.id = si.product_id
         LEFT JOIN categories c ON c.id = p.category_id
         ${clauses}
         ${g.group}
         ${totalLast('net DESC NULLS LAST, label ASC')}`,
      bind.values,
      ['net', 'units', 'cost'],
    )
  },
}

const salesByPayment: ReportSpec = {
  grant: 'reports.sales',
  note: 'These are tender amounts — what was handed over, VAT included — so they reconcile to the drawer and to the bank, not to the net sales figure.',
  async read({ scope, period, dimension, filters }) {
    if (dimension !== 'method') {
      throw new ApiError('INTERNAL', `Unknown sales-by-payment dimension "${dimension}"`)
    }
    const bind = binder()
    // `initcap(replace(…))` renders the enum label rather than a second vocabulary this file
    // would have to keep in step with the database's own.
    const dim: DimensionSql = {
      key: `p.method::text`,
      label: `initcap(replace(p.method::text, '_', ' '))`,
    }
    const g = grouped(dim)
    const clauses = where([
      `s.status <> 'voided'`,
      windowPredicate(period, bind.add, 's.sale_on'),
      branchPredicate(scope, bind.add, 's.branch_id'),
      ownSalesPredicate(scope, bind.add, 's'),
      filters.staff ? `s.staff_id = ${bind.add(filters.staff)}::uuid` : '',
    ])
    return runPass(
      `SELECT ${g.select},
              count(DISTINCT p.sale_id)::int AS orders,
              -- A tender is what the customer handed over, VAT included: this is the vocabulary's
              -- "charged", not its "net". No receipt splits its VAT across the methods it was paid
              -- with, so any tax-exclusive figure here would be an allocation the paper does not
              -- carry. Hence the measure's own name: tendered.
              round(sum(p.amount), 2)::text AS tendered
         FROM sale_payments p
         JOIN sales s ON s.id = p.sale_id
         ${clauses}
         ${g.group}
          ${totalLast('tendered DESC NULLS LAST, label ASC')}`,
      bind.values,
      ['orders', 'tendered'],
    )
  },
}

const salesByStaff: ReportSpec = {
  grant: 'reports.sales',
  note: 'A returned ticket is still counted as revenue it earned; the refund against it is its own document and shows in the sales summary.',
  async read({ scope, period, dimension, filters }) {
    // The till, not the drawer session. `registers` gains a row every time a drawer is opened,
    // so grouping a month of sales by it would answer "how did each session go" — which is the
    // daily till report's job — while appearing to answer "how did each till do".
    const dimensions: Record<string, DimensionSql> = {
      staff: { key: `st.id::text`, label: `COALESCE(st.name, 'No cashier recorded')` },
      register: { key: `t.id::text`, label: `COALESCE(t.name, 'No till recorded')` },
    }
    const dim = dimensions[dimension]
    if (!dim) throw new ApiError('INTERNAL', `Unknown sales-by-staff dimension "${dimension}"`)

    const bind = binder()
    const g = grouped(dim)
    const clauses = where([
      ...saleConditions({ scope, period, dimension, filters }, bind.add),
      methodPredicate(filters, bind.add),
    ])
    return runPass(
      `SELECT ${g.select},
              count(*)::int AS orders,
              round(sum(s.subtotal), 2)::text AS net,
              round(sum(s.subtotal + s.discount), 2)::text AS gross,
              round(sum(s.discount), 2)::text AS discounts,
              count(*) FILTER (WHERE s.status = 'returned')::int AS returns
         FROM sales s
         LEFT JOIN staff st ON st.id = s.staff_id
         LEFT JOIN pos_terminals t ON t.id = s.terminal_id
         ${clauses}
         ${g.group}
         ${totalLast('net DESC NULLS LAST, label ASC')}`,
      bind.values,
      ['orders', 'net', 'gross', 'discounts', 'returns'],
    )
  },
}

const salesByHour: ReportSpec = {
  grant: 'reports.sales',
  note: 'Hours and weekdays are the moment the receipt was keyed, in the timezone this deployment runs in.',
  async read({ scope, period, dimension, filters }) {
    const dim = saleTimeDimension(dimension)
    const bind = binder()
    const g = grouped(dim)
    const clauses = where([
      ...saleConditions({ scope, period, dimension, filters }, bind.add),
      methodPredicate(filters, bind.add),
    ])
    return runPass(
      `SELECT ${g.select},
              count(*)::int AS orders,
              round(sum(s.subtotal), 2)::text AS net
         FROM sales s
         ${clauses}
         ${g.group}
         ${totalLast('key ASC')}`,
      bind.values,
      ['orders', 'net'],
    )
  },
}


// ---------------------------------------------------------------------------
// Inventory — the shelf, as it stands and as it moved
// ---------------------------------------------------------------------------

/**
 * Stock the shop has ordered and not yet received, per product per branch.
 *
 * `invoiced_base` is what the delivery papers have already absorbed, so the remainder is what
 * is genuinely still to come; `GREATEST(…, 0)` is there because an over-receipt makes the
 * remainder negative, and "you are owed minus four cartons" is not a figure to print.
 *
 * Draft orders are excluded on purpose: a draft is somebody's intention, and a reorder list
 * that counts intentions is how a shop buys the same stock twice.
 *
 * The `WITH` is part of this constant, not of the callers. Both readers interpolate it at character
 * 1 of their statement, and a fragment that only becomes a statement when the caller remembers a
 * keyword is exactly the bug `tsc` cannot see and the first real request can.
 */
const INCOMING_CTE = `
  WITH incoming AS (
    SELECT pol.product_id,
           po.branch_id,
           sum(GREATEST(pol.quantity_base - COALESCE(pol.invoiced_base, 0), 0)) AS incoming
      FROM purchase_order_lines pol
      JOIN purchase_orders po ON po.id = pol.po_id
     WHERE po.status IN ('sent', 'partially_received')
     GROUP BY pol.product_id, po.branch_id
  )`

const stockValuation: ReportSpec = {
  grant: 'reports.inventory',
  position: true,
  note: 'Valued at the catalogue’s current cost and shelf price. `product_batches` is read for identity and expiry, but not for costing: a batch-cost or moving-average valuation is a decision the shop has to make first, and picking one silently would invent an accounting policy.',
  async read({ scope, dimension, filters }) {
    const dimensions: Record<string, DimensionSql> = {
      product: { key: `p.id::text`, label: `p.name` },
      branch: { key: `b.id::text`, label: `COALESCE(b.name, 'Unknown branch')` },
      status: { key: `vs.status::text`, label: `initcap(vs.status::text)` },
    }
    const dim = dimensions[dimension]
    if (!dim) throw new ApiError('INTERNAL', `Unknown stock-valuation dimension "${dimension}"`)

    const bind = binder()
    const g = grouped(dim)
    const clauses = where([
      branchPredicate(scope, bind.add, 'vs.branch_id'),
      statusFilter(filters, bind.add, 'vs.status::text'),
    ])
    return runPass(
      `${INCOMING_CTE}
       SELECT ${g.select},
              sum(vs.on_hand)::text AS onHand,
              COALESCE(sum(inc.incoming), 0)::text AS incoming,
              round(sum(round(vs.on_hand * COALESCE(p.cost, 0), 2)), 2)::text AS costValue,
              round(sum(round(vs.on_hand * COALESCE(p.price, 0), 2)), 2)::text AS retailValue
         FROM v_stock_status vs
         JOIN products p ON p.id = vs.product_id
         LEFT JOIN branches b ON b.id = vs.branch_id
         LEFT JOIN incoming inc ON inc.product_id = vs.product_id AND inc.branch_id = vs.branch_id
         ${clauses}
         ${g.group}
         ${totalLast('sum(round(vs.on_hand * COALESCE(p.cost, 0), 2)) DESC NULLS LAST, label ASC')}`,
      bind.values,
      ['onHand', 'incoming', 'costValue', 'retailValue'],
    )
  },
}

const stockMovement: ReportSpec = {
  grant: 'reports.inventory',
  note: 'Quantities are base units: a carton of 24 is 24 here, because the ledger stores nothing else.',
  async read({ scope, period, dimension, filters }) {
    const dimensions: Record<string, DimensionSql> = {
      day: { key: `to_char(m.occurred_at::date, 'YYYY-MM-DD')`, label: `to_char(m.occurred_at::date, 'YYYY-MM-DD')` },
      type: { key: `m.type::text`, label: `initcap(replace(m.type::text, '_', ' '))` },
      product: { key: `p.id::text`, label: `COALESCE(p.name, 'Deleted product')` },
      branch: { key: `b.id::text`, label: `COALESCE(b.name, 'Unknown branch')` },
    }
    const dim = dimensions[dimension]
    if (!dim) throw new ApiError('INTERNAL', `Unknown stock-movement dimension "${dimension}"`)

    const bind = binder()
    const g = grouped(dim)
    const clauses = where([
      windowPredicate(period, bind.add, 'm.occurred_at::date'),
      branchPredicate(scope, bind.add, 'm.branch_id'),
    ])
    return runPass(
      `SELECT ${g.select},
              count(*)::int AS entries,
              sum(m.quantity)::text AS quantity,
              COALESCE(sum(m.quantity) FILTER (WHERE m.quantity > 0), 0)::text AS "quantityIn",
              COALESCE(sum(-m.quantity) FILTER (WHERE m.quantity < 0), 0)::text AS "quantityOut"
         FROM stock_movements m
         LEFT JOIN products p ON p.id = m.product_id
         LEFT JOIN branches b ON b.id = m.branch_id
         ${clauses}
         ${g.group}
         ${totalLast('count(*) DESC, label ASC')}`,
      bind.values,
      ['entries', 'quantity', 'quantityIn', 'quantityOut'],
    )
  },
}

const lowStock: ReportSpec = {
  grant: 'reports.inventory',
  position: true,
  note: 'The suggested order brings the shelf back to its reorder point and no further: the shop has not set a cover-period or a pack-rounding rule, and inventing one here would put a buying policy inside a query.',
  async read({ scope, dimension, filters }) {
    const dimensions: Record<string, DimensionSql> = {
      product: { key: `p.id::text`, label: `p.name` },
      branch: { key: `b.id::text`, label: `COALESCE(b.name, 'Unknown branch')` },
      status: { key: `vs.status::text`, label: `initcap(vs.status::text)` },
    }
    const dim = dimensions[dimension]
    if (!dim) throw new ApiError('INTERNAL', `Unknown low-stock dimension "${dimension}"`)

    const bind = binder()
    const g = grouped(dim)
    const clauses = where([
      // The catalogue's standing restriction: this report is the reorder list, not the shelf.
      `vs.status IN ('low', 'out')`,
      branchPredicate(scope, bind.add, 'vs.branch_id'),
      statusFilter(filters, bind.add, 'vs.status::text'),
    ])
    const toOrder = `GREATEST(vs.reorder_point - vs.on_hand, 0)`
    return runPass(
      `${INCOMING_CTE}
       SELECT ${g.select},
              sum(vs.on_hand)::text AS onHand,
              sum(vs.reorder_point)::text AS "reorderPoint",
              COALESCE(sum(inc.incoming), 0)::text AS incoming,
              sum(${toOrder})::text AS "toOrder",
              round(sum(round(${toOrder} * COALESCE(p.cost, 0), 2)), 2)::text AS "orderCost"
         FROM v_stock_status vs
         JOIN products p ON p.id = vs.product_id
         LEFT JOIN branches b ON b.id = vs.branch_id
         LEFT JOIN incoming inc ON inc.product_id = vs.product_id AND inc.branch_id = vs.branch_id
         ${clauses}
         ${g.group}
         ${totalLast('sum(vs.on_hand) ASC, label ASC')}`,
      bind.values,
      ['onHand', 'reorderPoint', 'incoming', 'toOrder', 'orderCost'],
    )
  },
}

// ---------------------------------------------------------------------------
// Purchasing — the supplier's paper
// ---------------------------------------------------------------------------

const supplierSpend: ReportSpec = {
  grant: 'reports.purchasing',
  note: 'An order is a promise, not a delivery: this report counts what was ordered, dated as the order paper says. What arrived is the purchase invoice, and the payables report is what is owed.',
  async read({ scope, period, dimension, filters }) {
    const dimensions: Record<string, DimensionSql> = {
      supplier: { key: `sup.id::text`, label: `sup.name` },
      status: { key: `po.status::text`, label: `initcap(replace(po.status::text, '_', ' '))` },
      branch: { key: `b.id::text`, label: `COALESCE(b.name, 'Unknown branch')` },
    }
    const dim = dimensions[dimension]
    if (!dim) throw new ApiError('INTERNAL', `Unknown supplier-spend dimension "${dimension}"`)

    const bind = binder()
    const g = grouped(dim)
    const clauses = where([
      windowPredicate(period, bind.add, 'po.ordered_on'),
      branchPredicate(scope, bind.add, 'po.branch_id'),
    ])
    return runPass(
      `SELECT ${g.select},
              count(*)::int AS orders,
              COALESCE(sum(line_count), 0)::int AS lines,
              round(sum(po.total), 2)::text AS value,
              round(avg(po.total), 2)::text AS "avgOrder",
              count(*) FILTER (WHERE po.status = 'sent')::int AS open
         FROM purchase_orders po
         JOIN suppliers sup ON sup.id = po.supplier_id
         LEFT JOIN branches b ON b.id = po.branch_id
         LEFT JOIN LATERAL (SELECT count(*) AS line_count FROM purchase_order_lines pol WHERE pol.po_id = po.id) lc ON TRUE
         ${clauses}
         ${g.group}
         ${totalLast('sum(po.total) DESC NULLS LAST, label ASC')}`,
      bind.values,
      ['orders', 'lines', 'value', 'avgOrder', 'open'],
    )
  },
}

const payablesAging: ReportSpec = {
  grant: 'reports.purchasing',
  position: true,
  note: 'Buckets come from `v_payables_aging`, which is the one definition of overdue in this application: due today or later is current, then 1–30, 31–60 and 60+ from the due date. A bill with no due date is current, because nothing has yet been missed.',
  async read({ dimension }) {
    const dimensions: Record<string, DimensionSql> = {
      supplier: { key: `a.supplier_id::text`, label: `a.supplier_name` },
      bucket: { key: `a.bucket`, label: `CASE a.bucket
                   WHEN 'current' THEN 'Not yet due'
                   WHEN '1_30' THEN '1–30 days overdue'
                   WHEN '31_60' THEN '31–60 days overdue'
                   WHEN 'over_60' THEN 'Over 60 days overdue'
                   ELSE initcap(replace(a.bucket, '_', ' ')) END` },
      status: { key: `sb.status::text`, label: `initcap(replace(sb.status::text, '_', ' '))` },
    }
    const dim = dimensions[dimension]
    if (!dim) throw new ApiError('INTERNAL', `Unknown payables-aging dimension "${dimension}"`)

    const bind = binder()
    const g = grouped(dim)
    return runPass(
      `SELECT ${g.select},
              count(*)::int AS bills,
              round(sum(a.total), 2)::text AS total,
              round(sum(a.paid), 2)::text AS paid,
              round(sum(a.outstanding), 2)::text AS outstanding
         FROM v_payables_aging a
         JOIN supplier_bills sb ON sb.id = a.bill_id
         ${where([`a.outstanding > 0`])}
         ${g.group}
         ${totalLast('sum(a.outstanding) DESC NULLS LAST, label ASC')}`,
      bind.values,
      ['bills', 'total', 'paid', 'outstanding'],
    )
  },
}

// ---------------------------------------------------------------------------
// Finance — the figures a shop files
// ---------------------------------------------------------------------------

/**
 * The profit and loss statement.
 *
 * SIGNED AMOUNTS, AND WHY THAT IS THE ONLY SHAPE THAT ADDS UP
 *   Every source contributes one column of signed money: revenue positive, cost of sales and
 *   spend negative, refunds negative. Grouped by statement line you get a P&L you can read down;
 *   grouped by month you get that month's result; the footer is the net result of the window.
 *   Unsigned rows would make the footer a meaningless sum of magnitudes — revenue plus rent plus
 *   cost of sales — which is the sort of number a report should never print.
 *
 *   Gross profit is deliberately NOT a row. It is revenue net of cost of sales, and putting it
 *   beside its own two components would count both of them twice in the total. Read it off the
 *   two lines, or off the margin the sales summary already computes.
 *
 * ONE UNION, THEN ONE GROUP BY
 *   The four sources are at four grains, so they are unioned at their finest grain first and
 *   aggregated once, here. Summing four separate per-source queries and adding the answers in
 *   JavaScript would put the shop's profit behind four roundings instead of one.
 */
const profitLoss: ReportSpec = {
  grant: 'reports.finance',
  note: 'Cost of sales is the cost the till froze on each line. A line sold before that column existed contributes no cost, so the gross result is an upper bound until the backfill runs.',
  async read({ scope, period, dimension, filters }) {
    const bind = binder()
    // Each source is predicated separately, and the predicates are bound in the order the
    // branches appear in the text below. Re-deriving one shared WHERE for all four would be
    // wrong on its face — expenses have no branch and refunds have no line.
    const saleWhere = where([...saleConditions({ scope, period, dimension, filters }, bind.add)])
    const refundWhere = where([
      `s.status <> 'voided'`,
      windowPredicate(period, bind.add, 'sr.returned_on'),
      branchPredicate(scope, bind.add, 's.branch_id'),
      ownSalesPredicate(scope, bind.add, 's'),
    ])
    const costWhere = where([...saleConditions({ scope, period, dimension, filters }, bind.add)])
    const expenseWhere = where([
      windowPredicate(period, bind.add, 'e.spent_on'),
      filters.category ? `e.category = ${bind.add(filters.category)}` : '',
    ])

    const dim: DimensionSql =
      dimension === 'month'
        ? { key: `to_char(st.month, 'YYYY-MM')`, label: `to_char(st.month, 'YYYY-MM')` }
        : dimension === 'item'
          ? { key: `st.item`, label: `st.item` }
          : { key: `st.category`, label: `st.category` }

    const g = grouped(dim)
    return runPass(
      `WITH statement AS (
         SELECT date_trunc('month', s.sale_on)::date AS month,
                'Revenue'::text AS item,
                'Sales'::text AS category,
                s.subtotal AS amount
           FROM sales s
           ${saleWhere}
         UNION ALL
         -- The refund carries its own document date, which may be a month after the sale it
         -- reverses. That is the correct accounting: the money left the drawer this month.
         SELECT date_trunc('month', sr.returned_on)::date, 'Refunds', 'Sales', -sr.amount
           FROM sale_returns sr
           JOIN sales s ON s.id = sr.sale_id
           ${refundWhere}
         UNION ALL
         SELECT date_trunc('month', s.sale_on)::date, 'Cost of sales', 'Sales',
                -round(si.quantity_base * COALESCE(si.base_unit_cost, 0), 2)
           FROM sales s
           JOIN sale_items si ON si.sale_id = s.id
           ${costWhere}
         UNION ALL
         SELECT date_trunc('month', e.spent_on)::date, 'Expense — ' || e.category, e.category, -e.amount
           FROM expenses e
           ${expenseWhere}
       )
       SELECT ${g.select},
              round(sum(st.amount), 2)::text AS amount
         FROM statement st
         ${g.group}
         ${totalLast('sum(st.amount) DESC, label ASC')}`,
      bind.values,
      ['amount'],
    )
  },
}

const taxSummary: ReportSpec = {
  grant: 'reports.finance',
  note: 'Output VAT only — what the shop collected. What it paid on purchases sits in the purchase invoices and belongs on a VAT return, which this report is not.',
  async read({ scope, period, dimension, filters }) {
    const dimensions: Record<string, DimensionSql> = {
      month: saleDateDimension('month'),
      week: saleDateDimension('week'),
      rating: { key: `COALESCE(vt.name, 'No VAT type')`, label: `COALESCE(vt.name, 'No VAT type')` },
    }
    const dim = dimensions[dimension]
    if (!dim) throw new ApiError('INTERNAL', `Unknown tax-summary dimension "${dimension}"`)

    const bind = binder()
    const g = grouped(dim)
    const clauses = where([...saleConditions({ scope, period, dimension, filters }, bind.add)])
    return runPass(
      `SELECT ${g.select},
              round(sum(s.subtotal), 2)::text AS net,
              round(sum(s.tax), 2)::text AS tax
         FROM sales s
         LEFT JOIN vat_types vt ON vt.id = s.vat_type_id
         ${clauses}
         ${g.group}
         ${totalLast('key ASC')}`,
      bind.values,
      ['net', 'tax'],
    )
  },
}

const expensesByCategory: ReportSpec = {
  grant: 'reports.finance',
  note: 'Expenses are entered against the till that paid them, and the row carries no branch, so this is the whole shop’s spending rather than one branch’s.',
  async read({ period, dimension, filters }) {
    const dimensions: Record<string, DimensionSql> = {
      category: { key: `e.category`, label: `e.category` },
      month: { key: `to_char(e.spent_on, 'YYYY-MM')`, label: `to_char(e.spent_on, 'YYYY-MM')` },
      paidFrom: { key: `COALESCE(a.id::text, 'unpaid')`, label: `COALESCE(a.name, 'No account recorded')` },
    }
    const dim = dimensions[dimension]
    if (!dim) throw new ApiError('INTERNAL', `Unknown expenses-by-category dimension "${dimension}"`)

    const bind = binder()
    const g = grouped(dim)
    const clauses = where([
      windowPredicate(period, bind.add, 'e.spent_on'),
      filters.category ? `e.category = ${bind.add(filters.category)}` : '',
    ])
    return runPass(
      `SELECT ${g.select},
              count(*)::int AS entries,
              round(sum(e.amount), 2)::text AS amount,
              round(avg(e.amount), 2)::text AS "avgEntry"
         FROM expenses e
         LEFT JOIN accounts a ON a.id = e.paid_from_account_id
         ${clauses}
         ${g.group}
         ${totalLast('sum(e.amount) DESC NULLS LAST, label ASC')}`,
      bind.values,
      ['entries', 'amount', 'avgEntry'],
    )
  },
}

const receivablesAging: ReportSpec = {
  grant: 'reports.finance',
  position: true,
  note: 'Balances are the register, not a period: `customers.due` is what each customer owes right now. The buckets come from `v_receivables_aging`, which dates them from the customer’s last payment because the schema records no invoice-level due dates.',
  async read({ dimension }) {
    const dimensions: Record<string, DimensionSql> = {
      customer: { key: `a.customer_id::text`, label: `a.name` },
      group: { key: `COALESCE(cg.id::text, 'none')`, label: `COALESCE(cg.name, 'No group')` },
      bucket: { key: `a.bucket`, label: `CASE a.bucket
                   WHEN 'none' THEN 'Nothing owed'
                   WHEN 'unknown' THEN 'No payment history'
                   WHEN '1_30' THEN 'Last paid within 30 days'
                   WHEN '31_60' THEN 'Last paid 31–60 days ago'
                   ELSE 'No payment in over 90 days' END` },
    }
    const dim = dimensions[dimension]
    if (!dim) throw new ApiError('INTERNAL', `Unknown receivables dimension "${dimension}"`)

    const bind = binder()
    const g = grouped(dim)
    return runPass(
      `SELECT ${g.select},
              round(sum(a.due), 2)::text AS due,
              round(sum(c.credit_limit), 2)::text AS "limit"
         FROM v_receivables_aging a
         JOIN customers c ON c.id = a.customer_id
         LEFT JOIN customer_groups cg ON cg.id = c.group_id
         ${where([`a.due > 0`])}
         ${g.group}
         ${totalLast('sum(a.due) DESC NULLS LAST, label ASC')}`,
      bind.values,
      ['due', 'limit'],
    )
  },
}

// ---------------------------------------------------------------------------
// Staff — the drawer and the roster
// ---------------------------------------------------------------------------

const dailyTill: ReportSpec = {
  grant: 'reports.staff',
  position: true,
  note: 'Open drawers, plus drawers closed today — the set an operator verifies at close. What expected cash is, is defined once, in `v_pos_drawer`: float + cash sales + in − out. Older sessions belong to the day they were closed on, not to this list.',
  async read({ scope, dimension, filters }) {
    const dimensions: Record<string, DimensionSql> = {
      register: { key: `r.id::text`, label: `r.name` },
      openedBy: { key: `COALESCE(st.id::text, 'nobody')`, label: `COALESCE(st.name, 'Not recorded')` },
      branch: { key: `b.id::text`, label: `COALESCE(b.name, 'Unknown branch')` },
      status: { key: `r.status::text`, label: `initcap(r.status::text)` },
    }
    const dim = dimensions[dimension]
    if (!dim) throw new ApiError('INTERNAL', `Unknown daily-till dimension "${dimension}"`)

    const bind = binder()
    const g = grouped(dim)
    const clauses = where([
      branchPredicate(scope, bind.add, 'r.branch_id'),
      // Open now, or shut this shop-day. Anything older was counted and signed for already.
      `(r.status = 'open' OR r.closed_at >= date_trunc('day', now()))`,
      statusFilter(filters, bind.add, 'r.status::text'),
    ])
    return runPass(
      `SELECT ${g.select},
              round(sum(r.float_amount), 2)::text AS float,
              round(sum(r.cash_sales), 2)::text AS "cashSales",
              round(sum(v.expected_cash), 2)::text AS expected
         FROM registers r
         JOIN v_pos_drawer v ON v.register_id = r.id
         LEFT JOIN staff st ON st.id = r.opened_by
         LEFT JOIN branches b ON b.id = r.branch_id
         ${clauses}
         ${g.group}
         ${totalLast('sum(r.cash_sales) DESC NULLS LAST, label ASC')}`,
      bind.values,
      ['float', 'cashSales', 'expected'],
    )
  },
}

const attendanceSummary: ReportSpec = {
  grant: 'reports.staff',
  note: 'Hours are clock-in to clock-out as recorded, including any break: the schema stores one pair of instants per day and no break rule, so a shorter figure would be an inference about somebody’s pay.',
  async read({ scope, period, dimension, filters }) {
    const dimensions: Record<string, DimensionSql> = {
      staff: { key: `st.id::text`, label: `st.name` },
      status: { key: `a.state::text`, label: `initcap(replace(a.state::text, '_', ' '))` },
      day: { key: `to_char(a.work_date, 'YYYY-MM-DD')`, label: `to_char(a.work_date, 'YYYY-MM-DD')` },
    }
    const dim = dimensions[dimension]
    if (!dim) throw new ApiError('INTERNAL', `Unknown attendance dimension "${dimension}"`)

    const bind = binder()
    const g = grouped(dim)
    const clauses = where([
      windowPredicate(period, bind.add, 'a.work_date'),
      branchPredicate(scope, bind.add, 'st.branch_id'),
      filters.staff ? `a.staff_id = ${bind.add(filters.staff)}::uuid` : '',
      statusFilter(filters, bind.add, 'a.state::text'),
    ])
    return runPass(
      `SELECT ${g.select},
              count(*)::int AS days,
              count(*) FILTER (WHERE a.state = 'on_time')::int AS "onTime",
              count(*) FILTER (WHERE a.state = 'late')::int AS late,
              count(*) FILTER (WHERE a.state = 'absent')::int AS absent,
              round(COALESCE(sum(EXTRACT(EPOCH FROM (a.clock_out - a.clock_in)) / 3600), 0)::numeric, 1)::text AS hours
         FROM attendance a
         JOIN staff st ON st.id = a.staff_id
         ${clauses}
         ${g.group}
         ${totalLast('count(*) DESC, label ASC')}`,
      bind.values,
      ['days', 'onTime', 'late', 'absent', 'hours'],
    )
  },
}

// ---------------------------------------------------------------------------
// The registry
// ---------------------------------------------------------------------------

/**
 * Every catalogue id, its grant, and the read that answers it.
 *
 * Keyed by the catalogue id rather than exported as seventeen functions so `verify:reports`
 * can assert that the two lists are identical: a report added to the catalogue without a read
 * here would render a screen that refuses at run time, and the omission would be discovered by
 * a shop owner, at a counter, on the number they came for.
 */
export const reportSpecs: Record<string, ReportSpec> = {
  'sales-summary': salesSummary,
  'sales-by-product': salesByProduct,
  'sales-by-category': salesByCategory,
  'sales-by-payment': salesByPayment,
  'sales-by-staff': salesByStaff,
  'sales-by-hour': salesByHour,
  'stock-valuation': stockValuation,
  'stock-movement': stockMovement,
  'low-stock': lowStock,
  'supplier-spend': supplierSpend,
  'payables-aging': payablesAging,
  'profit-loss': profitLoss,
  'tax-summary': taxSummary,
  'expenses-by-category': expensesByCategory,
  'receivables-aging': receivablesAging,
  'daily-till': dailyTill,
  'attendance-summary': attendanceSummary,
}
