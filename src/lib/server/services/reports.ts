import 'server-only'

// The reports service: who may run what, over which window, and what the answer looks like.
//
// WHAT THIS FILE DECIDES
//   `report-sql.ts` answers "what SQL produces this figure". This file answers the three
//   questions a request raises around it: is this caller entitled to this report, what dates is
//   it about, and how does an aggregate become the document the screen renders.
//
// THE GRANT IS PER REPORT, AND THAT IS THE POINT
//   `security/report-access.ts` asks for *any* reporting grant, which is right for listing the
//   catalogue and wrong for running one: the list is a menu, the report is the meal. Every entry
//   in `reportSpecs` names the single grant covering the data it reads, so `reports.sales` does
//   not open the drawer report and `reports.staff` does not open the payables aging. The refusal
//   names the grant and the roles holding it, because "not allowed" sends an owner to ask around
//   and "reports.finance — Owner or Administrator" gets them an answer.
//
// THE COMPARISON WINDOW IS THE PREVIOUS PERIOD, NOT THE SAME ONE LAST YEAR
//   Headline tiles compare an equally long window immediately before this one. The same week
//   last year is the better staffing argument; "vs previous" is what the tile says, so it has to
//   mean the previous one. The dates of that window are returned so the footnote can print them.
//
// NOTHING HERE ADDS MONEY
//   Totals come from the database (see the `GROUPING SETS` note in `report-sql.ts`). JavaScript
//   fills in the derived measures the catalogue declares — a subtraction, a ratio, a share —
//   from operands Postgres already summed, rounded once at the precision the column declares.
//   That is display arithmetic on exact inputs, the same bargain `formatMoneyString` strikes in
//   the browser: the digits stay the ledger's, the last rounding is the paper's.

import { findReport, periodPresets, reportGroups, reports as catalogueEntries } from '@/lib/reports/catalog'
import type {
  ReportCatalogue,
  ReportCatalogueEntry,
  ReportColumn,
  ReportDefinition,
  ReportFilterOptions,
  ReportPeriod,
  ReportResult,
  ReportRow,
  ReportSummaryTile,
} from '@/lib/reports/types'
import { MAX_PERIOD_DAYS, MAX_REPORT_ROWS, type ReportRunQuery } from '../contracts/reports'
import { query } from '../db/pool'
import { ApiError } from '../http/errors'
import { isOwner, principalAllows, rolesHolding } from '../security/rbac'
import type { Principal } from '../security/session'
import {
  reportSpecs,
  type EngineRow,
  type ReportFilters,
  type ReportScope,
  type ReportWindow,
  type SpecContext,
} from './report-sql'

/** The catalogue's `Measure[]`, which `deriveMeasures` walks without the whole definition. */
type Measures = ReportDefinition['measures']

// ---------------------------------------------------------------------------
// Scope: whose numbers these are
// ---------------------------------------------------------------------------

/**
 * The slice of the shop a report may read.
 *
 * Mirrors `services/hr-common.ts`: the role carrying `*` owns every branch, so an owner naming
 * no branch sees the whole shop and an owner naming another gets it. Everyone else is pinned to
 * their session's branch, and asking for a different one is a refusal rather than a quiet
 * substitution of their own figures — a report that answers a different question from the one
 * asked is how a chain stops believing its own numbers.
 */
export function reportScope(principal: Principal, requestedBranch?: string): ReportScope {
  const owner = isOwner(principal)
  if (!owner && requestedBranch && requestedBranch !== principal.branchId) {
    throw new ApiError('FORBIDDEN', 'You can only report on your own branch.')
  }
  // A member holding only `sales.view_own` reports on their own counter. Holding neither sales
  // grant does not narrow them: `reports.sales` is the entitlement that lets them run the report
  // at all, and it is written to mean the shop's sales, not one till's.
  const ownCounter = principalOwnsOwnCounter(principal)
  return {
    branchId: owner ? (requestedBranch ?? null) : principal.branchId,
    ownSalesOf: ownCounter,
  }
}

// A tiny seam so `verify:reports` can reason about the two grants without reaching inside this
// module's logic. Kept separate rather than inlined because the double negative is the whole rule.
function principalOwnsOwnCounter(principal: Principal): string | null {
  const branchWide = principalAllows(principal, 'sales.view')
  return !branchWide && principalAllows(principal, 'sales.view_own') ? principal.staffId : null
}

// ---------------------------------------------------------------------------
// Period: which days, and compared with which
// ---------------------------------------------------------------------------

function localDay(offsetDays = 0): Date {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays)
}

function isoDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
}

/** Inclusive day count of a window. Both bounds are plain dates, so UTC noon is safe arithmetic. */
function dayCount(period: ReportWindow): number {
  const from = Date.parse(`${period.from}T12:00:00Z`)
  const to = Date.parse(`${period.to}T12:00:00Z`)
  return Math.trunc((to - from) / 86_400_000) + 1
}

export type ResolvedPeriod = { period: ReportPeriod; previous: ReportPeriod | null }

/**
 * Turns "the last 30 days" or an explicit pair into the two windows the engine runs.
 *
 * `mtd` is resolved here rather than with a `date_trunc` in SQL because the comparison has to be
 * the same number of days immediately before the window — month to date against last month to
 * the same day — and that arithmetic belongs in one place that a test can call.
 */
export function resolvePeriod(input: Pick<ReportRunQuery, 'preset' | 'from' | 'to'>): ResolvedPeriod {
  const today = localDay()
  let window: ReportWindow

  if (input.from && input.to) {
    window = { from: input.from, to: input.to }
  } else {
    const key = input.preset ?? '30d'
    const preset = periodPresets.find((candidate) => candidate.key === key)
    if (!preset) throw new ApiError('VALIDATION_ERROR', `“${key}” is not a period this report understands.`)
    window =
      key === 'today'
        ? { from: isoDay(today), to: isoDay(today) }
        : key === 'mtd'
          ? { from: isoDay(new Date(today.getFullYear(), today.getMonth(), 1)), to: isoDay(today) }
          : { from: isoDay(addDays(today, -(preset.days - 1))), to: isoDay(today) }
  }

  const days = dayCount(window)
  if (days < 1 || days > MAX_PERIOD_DAYS) {
    // Checked in the contract as well. The contract refuses a bad request; this refuses the
    // path, so a future caller that skips the schema still cannot ask for two years of lines.
    throw new ApiError('VALIDATION_ERROR', `A report covers between 1 and ${MAX_PERIOD_DAYS} days in one go.`)
  }

  const previousEnd = addDays(new Date(`${window.from}T12:00:00Z`), -1)
  const previousStart = addDays(previousEnd, -(days - 1))
  const previousWindow: ReportWindow = { from: isoDay(previousStart), to: isoDay(previousEnd) }

  return {
    period: {
      ...window,
      days,
      label: `${days} ${days === 1 ? 'day' : 'days'} · ${window.from} → ${window.to}`,
    },
    previous: {
      ...previousWindow,
      days: dayCount(previousWindow),
      label: `Previous ${dayCount(previousWindow)} ${dayCount(previousWindow) === 1 ? 'day' : 'days'}`,
    },
  }
}

// ---------------------------------------------------------------------------
// The catalogue
// ---------------------------------------------------------------------------

/**
 * The report list, with the two things only the server knows attached to it.
 *
 * Locked entries are listed rather than hidden. A catalogue that silently shows eight of
 * seventeen reports teaches the operator that the feature is small; one that shows seventeen and
 * names the grant that opens each teaches them who to ask. Listing is no privilege beyond
 * running one report — the same reasoning `report-access.ts` records for its own floor.
 */
export async function listReports(principal: Principal): Promise<ReportCatalogue> {
  const scope = reportScope(principal)

  // One `rolesHolding` lookup per distinct grant rather than per report: five grants, seventeen
  // entries, five indexed queries — and a role list read from the database instead of copied.
  const holdersByGrant = new Map<string, string[]>()
  const entries: ReportCatalogueEntry[] = []

  for (const definition of catalogue()) {
    const spec = reportSpecs[definition.id]
    if (!spec) {
      // A catalogue entry with no read is a bug in this file, not a state to render: say so in
      // the log rather than show a report that refuses with a 404-shaped message.
      console.error(`[reports] “${definition.id}” is in the catalogue with no read behind it`)
      continue
    }
    const allowed = principalAllows(principal, spec.grant)
    let rolesThatCanRun: string[] = []
    if (!allowed) {
      const cached = holdersByGrant.get(spec.grant)
      rolesThatCanRun = cached ?? (await rolesHolding(spec.grant))
      holdersByGrant.set(spec.grant, rolesThatCanRun)
    }
    entries.push({
      id: definition.id,
      title: definition.title,
      purpose: definition.purpose,
      group: definition.group,
      source: definition.source,
      periodFilterable: !spec.position,
      dimensions: definition.dimensions.map(({ key, label }) => ({ key, label })),
      measures: definition.measures.map(({ key, label, format }) => ({ key, label, format })),
      headline: definition.headline,
      filters: definition.filters ?? [],
      hasChart: Boolean(definition.chart),
      allowed,
      requiredGrant: spec.grant,
      rolesThatCanRun,
    })
  }

  return {
    periodPresets: periodPresets.map(({ key, label, days }) => ({ key, label, days })),
    maxPeriodDays: MAX_PERIOD_DAYS,
    groups: reportGroups,
    reports: entries,
    dataRange: await tradingRange(scope),
  }
}

/** The catalogue, in its own order. `verify:reports` proves this list and `reportSpecs` are the same seventeen. */
function catalogue() {
  return catalogueEntries
}

/**
 * The span the shop's own trading covers, so the hub can say which dates its figures are about
 * instead of inventing a range the way the demo did.
 *
 * `min`/`max` over `sales_sale_on_idx` are two index corners rather than a scan, and the
 * predicate is the caller's branch. Null when nothing has been rung up: "no trading yet" is the
 * answer, and it is a different answer from "no sales in this period".
 */
async function tradingRange(scope: ReportScope): Promise<{ from: string; to: string } | null> {
  const result = await query<{ from: string | null; to: string | null }>(
    `SELECT to_char(min(sale_on), 'YYYY-MM-DD') AS "from",
            to_char(max(sale_on), 'YYYY-MM-DD') AS "to"
       FROM sales s
      WHERE s.status <> 'voided'
        AND ($1::uuid IS NULL OR s.branch_id = $1)`,
    [scope.branchId],
  )
  const row = result.rows[0]
  return row?.from && row?.to ? { from: row.from, to: row.to } : null
}

// ---------------------------------------------------------------------------
// Running one report
// ---------------------------------------------------------------------------

/** The vocabularies a `status` filter may take, per report. The enum is the vocabulary. */
const STATUS_ENUM_BY_REPORT: Record<string, 'stock_status' | 'register_status'> = {
  'stock-valuation': 'stock_status',
  'low-stock': 'stock_status',
  'daily-till': 'register_status',
}

/**
 * Runs one report and returns the document the screen renders.
 *
 * The order is the order of the questions: does this report exist, is this caller entitled to
 * it, what may they see, over which window — and only then does anything reach SQL. An unknown
 * id is answered after the entitlement check rather than before it, so a stranger cannot
 * enumerate the catalogue by watching which ids refuse differently.
 */
export async function runReport(principal: Principal, reportId: string, input: ReportRunQuery): Promise<ReportResult> {
  const definition = findReport(reportId)
  const spec = reportSpecs[reportId]
  if (!definition || !spec) throw new ApiError('NOT_FOUND', `There is no report called “${reportId}”.`)
  if (!principalAllows(principal, spec.grant)) {
    throw ApiError.forbidden(spec.grant, await rolesHolding(spec.grant))
  }

  const scope = reportScope(principal, input.branch)
  // A dimension the report does not declare is refused rather than defaulted: silently grouping
  // by day when somebody asked for month would print a confident, wrong table.
  const dimension = input.group
    ? definition.dimensions.find((candidate) => candidate.key === input.group)?.key
    : definition.dimensions[0].key
  if (!dimension) {
    throw new ApiError(
      'VALIDATION_ERROR',
      `“${input.group}” is not a way to group ${definition.title}. It can be ${definition.dimensions.map((c) => c.label.toLowerCase()).join(', ')}.`,
    )
  }

  const filters: ReportFilters = {
    staff: input.staff,
    register: input.register,
    category: input.category,
    method: input.method,
    status: input.status,
  }
  const context: Omit<SpecContext, 'period'> = { scope, dimension, filters }

  // A position report ignores the window. `low-stock` today is not `low-stock` last March, and
  // showing a date range above a figure that does not depend on one is a false provenance.
  const resolved = spec.position ? null : resolvePeriod(input)

  const [currentRows, previousRows] = await Promise.all([
    spec.read({ ...context, period: resolved?.period ?? null }),
    resolved ? spec.read({ ...context, period: resolved.previous }) : Promise.resolve<EngineRow[]>([]),
  ])

  const shape = shapeRows(definition, dimension, currentRows)
  const previousTotals = resolved ? totalsOf(definition, previousRows) : null
  const { options, applied } = await resolveFilters(principal, scope, definition, filters)

  const notes = [spec.note, shape.truncated ? `Only the first ${MAX_REPORT_ROWS} groups are shown — narrow the dates or a filter for the rest.` : null]
    .filter((note): note is string => Boolean(note))
    .join(' ')

  return {
    meta: {
      id: definition.id,
      title: definition.title,
      purpose: definition.purpose,
      group: definition.group,
      generatedAt: new Date().toISOString(),
      sourceRows: shape.sourceRows,
      ...(notes ? { note: notes } : {}),
    },
    period: resolved?.period ?? null,
    comparisonPeriod: resolved?.previous ?? null,
    appliedFilters: applied,
    dimension: {
      key: dimension,
      label: definition.dimensions.find((candidate) => candidate.key === dimension)?.label ?? 'Group',
      options: definition.dimensions.map((candidate) => ({ value: candidate.key, label: candidate.label })),
    },
    filterOptions: options,
    columns: shape.columns,
    rows: shape.rows,
    totals: shape.totals,
    summary: summaryTiles(definition, shape.totals, previousTotals),
    chart: chartData(definition, shape.rows),
  }
}

// ---------------------------------------------------------------------------
// Shaping: an aggregate becomes a report
// ---------------------------------------------------------------------------

type Shaped = {
  columns: ReportColumn[]
  rows: ReportRow[]
  totals: Record<string, string>
  sourceRows: number
  truncated: boolean
}

function shapeRows(definition: ReportDefinition, dimension: string, rows: EngineRow[]): Shaped {
  const total = rows.find((row) => row.isTotal)
  const groups = rows.filter((row) => !row.isTotal)

  // `sourceRows` is the total row's walk count. Every group's own count is a slice of the same
  // walk, so adding them to the footer's would count the table twice.
  const sourceRows = total?.walked ?? groups.reduce((sum, row) => sum + row.walked, 0)

  const truncated = groups.length > MAX_REPORT_ROWS
  const visible = truncated ? groups.slice(0, MAX_REPORT_ROWS) : groups

  const totals = totalsOf(definition, rows)
  const values: ReportRow[] = visible.map((row) => ({
    id: row.key,
    dimension: row.label,
    values: deriveMeasures(definition.measures, row.values, totals),
  }))

  const declared = definition.dimensions.find((candidate) => candidate.key === dimension)
  const dimensionColumn: ReportColumn = {
    key: '__dimension',
    label: declared?.label ?? 'Group',
    format: declared?.format ?? 'text',
    align: 'left',
    isDimension: true,
  }

  return {
    columns: [
      dimensionColumn,
      ...definition.measures.map<ReportColumn>((measure) => ({
        key: measure.key,
        label: measure.label,
        format: measure.format,
        align: 'right',
        ...(measure.decimals === undefined ? {} : { decimals: measure.decimals }),
        isDimension: false,
      })),
    ],
    rows: sortRows(values, definition, dimensionColumn.format),
    totals,
    sourceRows,
    truncated,
  }
}

/** The footer row: the database's own totals, plus the measures derived from them. */
function totalsOf(definition: ReportDefinition, rows: EngineRow[]): Record<string, string> {
  const total = rows.find((row) => row.isTotal)
  return deriveMeasures(definition.measures, { ...(total?.values ?? {}) })
}

/**
 * Fills in the measures no column can answer.
 *
 * The catalogue declares `difference`, `ratio` and `share` against other measure keys in
 * declaration order, which is what lets `margin = profit / net` read the *derived* profit rather
 * than a second copy of the same arithmetic.
 *
 * A ratio over a zero denominator comes back blank, not `0`. "Margin 0.0%" and "there were no
 * sales" are different statements, and only one of them is a fact; a percentage column full of
 * zeroes is how a shop starts ignoring a percentage column.
 */
function deriveMeasures(
  measures: Measures,
  values: Record<string, string>,
  totals?: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = { ...values }
  for (const measure of measures) {
    if (measure.kind === 'difference') {
      const difference = Number(out[measure.numerator] ?? 0) - Number(out[measure.denominator] ?? 0)
      out[measure.key] = difference.toFixed(measure.decimals ?? 2)
      continue
    }
    if (measure.kind === 'ratio') {
      const denominator = Number(out[measure.denominator] ?? 0)
      const numerator = Number(out[measure.numerator] ?? 0)
      out[measure.key] =
        denominator === 0 ? '' : ((numerator / denominator) * (measure.scale ?? 1)).toFixed(measure.decimals ?? 2)
      continue
    }
    if (measure.kind === 'share') {
      const base = Number((totals ?? out)[measure.of] ?? 0)
      const value = Number(out[measure.of] ?? 0)
      out[measure.key] = base === 0 ? '' : ((value / base) * 100).toFixed(measure.decimals ?? 1)
    }
  }
  return out
}

/**
 * The order the report declared.
 *
 * `__dimension` sorts on the key when the dimension is a date or an hour — the key is the
 * sortable form precisely so a month list is not ordered by how its label happens to read — and
 * on the label when it is a name. Measure columns sort on the number; a blank derived cell sorts
 * last in both directions rather than appearing as a zero.
 */
function sortRows(rows: ReportRow[], definition: ReportDefinition, dimensionFormat: ReportColumn['format']): ReportRow[] {
  const sort = definition.sort
  if (!sort) return rows
  const direction = sort.dir === 'asc' ? 1 : -1

  if (sort.key === '__dimension') {
    const byKey = dimensionFormat === 'date' || dimensionFormat === 'number'
    return rows.sort((a, b) =>
      byKey ? a.id.localeCompare(b.id) * direction : a.dimension.localeCompare(b.dimension, undefined, { numeric: true }) * direction,
    )
  }

  return rows.sort((a, b) => {
    const left = a.values[sort.key]
    const right = b.values[sort.key]
    if (left === '' || left === undefined) return 1
    if (right === '' || right === undefined) return -1
    return (Number(left) - Number(right)) * direction
  })
}

/** The tiles above the table: this window's figure, the previous one, and the change between them. */
function summaryTiles(
  definition: ReportDefinition,
  totals: Record<string, string>,
  previousTotals: Record<string, string> | null,
): ReportSummaryTile[] {
  return definition.headline.flatMap((key) => {
    const measure = definition.measures.find((candidate) => candidate.key === key)
    if (!measure) return []
    const decimals = measure.decimals ?? (measure.format === 'percent' || measure.format === 'decimal' ? 1 : 2)
    const value = totals[key] ?? '0'
    const previous = previousTotals?.[key] ?? null
    return [
      {
        key,
        label: measure.label,
        format: measure.format,
        value,
        previous,
        decimals,
        delta: deltaBetween(measure.format, value, previous),
      },
    ]
  })
}

/**
 * Percentage change, or percentage-POINT change for a metric that is already a percentage.
 *
 * The distinction matters on the tile: margin moving 40% → 45% is five points, not a twelve
 * percent improvement, and a shop that reads "12% better" will plan its buying on it.
 *
 * A zero previous window is not a baseline, so the tile says "no comparison" rather than
 * showing an infinite or 100% jump out of nothing.
 */
function deltaBetween(format: ReportSummaryTile['format'], value: string, previous: string | null): number | null {
  if (previous === null || previous === '' || value === '') return null
  const now = Number(value)
  const before = Number(previous)
  if (!Number.isFinite(now) || !Number.isFinite(before)) return null
  if (format === 'percent') return Math.round((now - before) * 10) / 10
  if (before === 0) return null
  return Math.round(((now - before) / Math.abs(before)) * 1000) / 10
}

/**
 * The chart's rows: the plotted measure per group, truncated to the number of bars the spec
 * says it can show. A chart of 400 bars is not a chart, and the detail table underneath already
 * holds every group.
 */
function chartData(definition: ReportDefinition, rows: ReportRow[]): ReportResult['chart'] {
  const chart = definition.chart
  if (!chart) return null
  const limit = chart.limit ?? (chart.type === 'bar' || chart.type === 'pie' ? 10 : rows.length)
  return {
    ...chart,
    data: rows.slice(0, limit).map((row) => {
      const point: Record<string, string> = { label: row.dimension }
      for (const series of chart.series) point[series.measure] = row.values[series.measure] ?? ''
      return point
    }),
  }
}

// ---------------------------------------------------------------------------
// Filters: what the pickers may offer, and what was applied
// ---------------------------------------------------------------------------

/**
 * The option lists for the filters this report declares, and the names of the ones in force.
 *
 * Ids out, ids back in. The demo filtered staff, category and register by display string, so
 * two cashiers with one name merged into a single row of a report someone acts on. Every list
 * here is capped: a picker holding ten thousand products is not a picker.
 */
async function resolveFilters(
  principal: Principal,
  scope: ReportScope,
  definition: ReportDefinition,
  filters: ReportFilters,
): Promise<{ options: ReportFilterOptions; applied: Record<string, string> }> {
  const declared = new Set(definition.filters ?? [])
  const empty: ReportFilterOptions = { branch: [], staff: [], register: [], category: [], method: [], status: [] }
  const options: ReportFilterOptions = { ...empty }

  if (declared.has('branch')) {
    const rows = await query<{ id: string; name: string }>(
      `SELECT id, name FROM branches WHERE ($1::uuid IS NULL OR id = $1) ORDER BY name`,
      [scope.branchId],
    )
    options.branch = rows.rows.map((row) => ({ value: row.id, label: row.name }))
  }
  if (declared.has('staff')) {
    const rows = await query<{ id: string; name: string }>(
      `SELECT id, name FROM staff
        WHERE ($1::uuid IS NULL OR branch_id = $1) AND status <> 'invited'
        ORDER BY lower(name), id LIMIT 200`,
      [scope.branchId],
    )
    options.staff = rows.rows.map((row) => ({ value: row.id, label: row.name }))
  }
  if (declared.has('register')) {
    const rows = await query<{ id: string; name: string }>(
      `SELECT id, name FROM pos_terminals
        WHERE ($1::uuid IS NULL OR branch_id = $1) AND is_active ORDER BY name, id LIMIT 200`,
      [scope.branchId],
    )
    options.register = rows.rows.map((row) => ({ value: row.id, label: row.name }))
  }
  if (declared.has('category')) {
    const rows = await query<{ id: string; name: string }>(`SELECT id, name FROM categories ORDER BY name, id LIMIT 200`)
    options.category = rows.rows.map((row) => ({ value: row.id, label: row.name }))
  }
  if (declared.has('method')) {
    // The enum's own values, in declaration order — not a vocabulary copied into this file and
    // left behind the day someone adds a tender type.
    const rows = await query<{ value: string }>(
      `SELECT unnest(enum_range(NULL::payment_method))::text AS value`,
    )
    options.method = rows.rows.map((row) => ({ value: row.value, label: row.value.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) }))
  }
  if (declared.has('status')) {
    const typeName = STATUS_ENUM_BY_REPORT[definition.id]
    if (typeName) {
      // Interpolated rather than bound: a type name is not a parameter. The value is from this
      // file's own table, never from the request.
      const rows = await query<{ value: string }>(`SELECT unnest(enum_range(NULL::${typeName}))::text AS value`)
      options.status = rows.rows.map((row) => ({ value: row.value, label: row.value.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) }))
    }
  }

  const applied = await describeAppliedFilters(filters, principal)
  return { options, applied }
}

/**
 * The filters in force, in the words the footnote prints.
 *
 * Resolved by id against the owning table — one indexed read each — so the line under the table
 * names the person or the till rather than echoing a uuid back at the operator who already knew
 * they had picked something.
 */
async function describeAppliedFilters(filters: ReportFilters, principal: Principal): Promise<Record<string, string>> {
  const applied: Record<string, string> = {}
  const lookup = async (sql: string, id: string): Promise<string> => {
    const row = await query<{ name: string }>(sql, [id])
    return row.rows[0]?.name ?? id
  }

  if (filters.staff) applied['Cashier'] = await lookup(`SELECT name FROM staff WHERE id = $1`, filters.staff)
  if (filters.register) applied['Register'] = await lookup(`SELECT name FROM pos_terminals WHERE id = $1`, filters.register)
  if (filters.category) applied['Category'] = await lookup(`SELECT name FROM categories WHERE id = $1`, filters.category)
  if (filters.method) applied['Payment'] = filters.method.replace(/_/g, ' ')
  if (filters.status) applied['Status'] = filters.status.replace(/_/g, ' ')
  // The branch is only worth naming when the caller can see more than one; otherwise every
  // report would carry "Branch: the one you are in" as if it were a filter they had chosen.
  if (!isOwner(principal)) applied['Branch'] = await lookup(`SELECT name FROM branches WHERE id = $1`, principal.branchId)
  return applied
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/**
 * The report as a file.
 *
 * The values are the ledger's own decimals, not the formatted cell: a CSV opens in a spreadsheet
 * where a currency symbol and a thousands separator turn a number into text, and the reason an
 * export exists at all is so somebody can add up a column themselves. The one concession to the
 * screen is the group label.
 *
 * A BOM up front because the tool most likely to open this one is Excel, and Excel reads a
 * UTF-8 file as Windows-1252 without it — which turns a supplier called "Café Imports" into a
 * question nobody can answer.
 */
export function reportCsv(result: ReportResult): { body: string; filename: string } {
  const lines = [
    result.columns.map((column) => cell(column.label)).join(','),
    ...result.rows.map((row) =>
      result.columns
        .map((column) => cell(column.isDimension ? row.dimension : (row.values[column.key] ?? '')))
        .join(','),
    ),
    result.columns
      .map((column, index) => cell(index === 0 ? `Total · ${result.rows.length} rows` : (result.totals[column.key] ?? '')))
      .join(','),
  ]
  const period = result.period
  return {
    body: `\uFEFF${lines.join('\r\n')}\r\n`,
    filename: `${result.meta.id}${period ? `_${period.from}_${period.to}` : ''}.csv`,
  }
}

function cell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}
