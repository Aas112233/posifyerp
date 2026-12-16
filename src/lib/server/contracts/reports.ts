import { z } from 'zod'

// The reports contract: what a caller may ask the engine to aggregate, and how far it may ask.
//
// WHAT IS NOT IN IT
//
//   * No permission name. Which grant unlocks which report is decided by the engine
//     (`services/report-sql.ts` maps every catalogue id to the one grant that covers its
//     data), because the answer depends on what the report reads: `attendance-summary` reads
//     people, `payables-aging` reads supplier money. A route-level `permission:` string could
//     only ever be one answer for seventeen questions.
//
//   * No `limit`. A report's answer is a handful of groups, and the engine caps them itself
//     (`MAX_REPORT_ROWS`). A caller-chosen row count on an aggregate is an invitation to ask
//     for the table.
//
// WHY THE PERIOD IS BOUNDED IN THE CONTRACT RATHER THAN IN A COMMENT
//
//   AGENTS.md: "never SUM/COUNT over full history in a request path". A report request is
//   exactly that path, and the only thing separating "this month" from "since the shop opened"
//   is the number in the query string. So the ceiling is validated before the session is even
//   read, and an over-long window is a 422 naming the limit rather than a query that gets
//   cancelled by `statement_timeout` and reported as a 500 blaming the server.
//
//   The window is 366 days — a year plus a leap day, so "the last twelve months" always fits
//   and "all data" never does. Reports that need the whole history are a job, not a request:
//   the rollup tables exist to become that answer.
export const MAX_PERIOD_DAYS = 366

/** How many groups one report may return. The detail table pages them in the browser. */
export const MAX_REPORT_ROWS = 1000

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD date.')
const uuid = z.string().uuid()

/** A period the client may name. `mtd` and the rest are resolved server-side, against the shop's day. */
export const reportPresetSchema = z.enum(['today', '7d', '30d', '90d', 'mtd', '12m'])
export type ReportPreset = z.infer<typeof reportPresetSchema>

/**
 * Filters shared by every report. `branch` is here because a report is a picture of a place;
 * whether the caller may name a place other than their own is decided by `listBranchScope` in
 * the service, never by this schema. Everything else is a report-specific narrowing of the
 * same read.
 */
const filterFields = {
  branch: uuid.optional(),
  staff: uuid.optional(),
  register: uuid.optional(),
  category: uuid.optional(),
  /** A `payment_method` label, validated against the enum by Postgres's own cast. */
  method: z.string().max(32).optional(),
  /** A status word the report understands (`low`, `open`, `sent`…). Free text: the SQL refuses. */
  status: z.string().max(32).optional(),
}

/** `GET /api/v1/reports` — the catalogue. Listing needs no filter; there is one list. */
export const reportCatalogQuerySchema = z.object({}).strict()

/**
 * `GET /api/v1/reports/[report]` — run one report.
 *
 * Either a preset or an explicit `from`/`to` pair, never a mixture: the client deletes one
 * when the other is typed, and a request carrying both would have to be resolved by deciding
 * which of the caller's two answers to believe.
 */
export const reportRunQuerySchema = z
  .object({
    preset: reportPresetSchema.optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    /** The dimension to group by. A catalogue key per report, checked against that report. */
    group: z.string().max(32).optional(),
    ...filterFields,
  })
  .strict()
  .superRefine((query, ctx) => {
    const explicit = Boolean(query.from || query.to)
    if (explicit && query.preset) {
      ctx.addIssue({
        code: 'custom',
        path: ['preset'],
        message: 'Pick either a preset period or a start and end date, not both.',
      })
    }
    if (explicit && (!query.from || !query.to)) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: 'A custom period needs both a start and an end date.',
      })
    }
    if (query.from && query.to && query.from > query.to) {
      ctx.addIssue({
        code: 'custom',
        path: ['from'],
        message: 'The start date has to come before the end date.',
      })
    }
    if (query.from && query.to) {
      const days = Math.trunc((Date.parse(`${query.to}T00:00:00Z`) - Date.parse(`${query.from}T00:00:00Z`)) / 86_400_000) + 1
      if (days > MAX_PERIOD_DAYS) {
        ctx.addIssue({
          code: 'custom',
          path: ['to'],
          message: `A report covers at most ${MAX_PERIOD_DAYS} days in one go. Narrow the dates, and ask for a longer history as an export.`,
        })
      }
    }
  })

export type ReportRunQuery = z.infer<typeof reportRunQuerySchema>

/** `GET /api/v1/reports/[report]/csv` — the same report as a file. Same query, same refusals. */
export const reportCsvQuerySchema = reportRunQuerySchema
