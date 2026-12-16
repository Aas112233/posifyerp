import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { reportRunQuerySchema, type ReportRunQuery } from '@/lib/server/contracts/reports'
import { assertReportFloor } from '@/lib/server/security/report-access'
import { runReport } from '@/lib/server/services/reports'

// A catalogue id is a slug written in this repository, not a user's words: 64 characters covers the
// longest of them with room to grow, and refuses a request that is really a probe.
const reportIdSchema = z.string().min(1).max(64)

// GET /api/v1/reports/[report]?preset=30d|from=&to=&group=&branch=&staff=&register=&category=&method=&status=
//
// One endpoint for all seventeen reports, because they are one operation — aggregate this over that
// window — and the differences between them are data, not routes. Which grant unlocks which report
// is decided by the engine (`services/report-sql.ts` maps each id to the one grant covering its
// data), so this route carries no `permission:` string: the answer depends on the id in the path,
// and a route-level string could only ever be one answer for seventeen questions.
//
// Before any SQL runs the service has answered, in order: does this report exist, may this caller
// run it, what may they see (their branch, or their own counter), and over which window — the window
// capped in the contract at `MAX_PERIOD_DAYS`, so no request path sums the shop's whole history.
export const GET = apiRoute(
  { search: reportRunQuerySchema, rate: { scope: 'report-run', limit: 30, windowMs: 60_000 } },
  async ({ principal, params, search }) => {
    await assertReportFloor(principal)
    const result = await runReport(principal, reportIdSchema.parse(params.report), search as ReportRunQuery)
    return {
      data: result,
      meta: {
        report: result.meta.id,
        sourceRows: result.meta.sourceRows,
        rows: result.rows.length,
        period: result.period ? `${result.period.from}→${result.period.to}` : null,
      },
    }
  },
)
