import { reportCsvQuerySchema, type ReportRunQuery } from '@/lib/server/contracts/reports'
import { errorResponse, NO_STORE } from '@/lib/server/http/envelope'
import { ApiError } from '@/lib/server/http/errors'
import { checkRate } from '@/lib/server/security/ratelimit'
import { assertReportFloor } from '@/lib/server/security/report-access'
import { requirePrincipal } from '@/lib/server/security/session'
import { newRequestId } from '@/lib/server/security/tokens'
import { reportCsv, runReport } from '@/lib/server/services/reports'

// GET /api/v1/reports/[report]/csv — the report the operator is looking at, as a file.
//
// WHY THIS ONE ROUTE IS NOT WRAPPED IN `apiRoute`
//   The harness returns the one JSON envelope, and a spreadsheet is not JSON. It is still the same
//   pipeline in the same order: request id, identity, the report floor, the rate limit, validation,
//   then the read — and the same `errorResponse` on any refusal, so a failed download fails with the
//   envelope every other endpoint uses rather than with a half-written file.
//
//   There is no separate permission here on purpose: the query, the entitlement and the window are
//   the run's (`reportCsvQuerySchema` IS `reportRunQuerySchema`), and the rate limit is the run's
//   scope. An export that was cheaper, wider or looser than the screen it mirrors would be the way
//   round to do it wrong.
const RATE = { scope: 'report-run', limit: 30, windowMs: 60_000 }

export async function GET(
  request: Request,
  context: { params: Promise<{ report: string }> },
): Promise<Response> {
  const requestId = newRequestId()
  try {
    const { report } = await context.params
    const principal = await requirePrincipal(request)
    await assertReportFloor(principal)

    const decision = checkRate(`${RATE.scope}:staff`, principal.staffId, RATE.limit, RATE.windowMs)
    if (!decision.allowed) {
      throw new ApiError('RATE_LIMITED', 'Too many report requests. Try again in a moment.', {
        retryAfterSeconds: decision.retryAfterSeconds,
      })
    }

    const query = reportCsvQuerySchema.parse(Object.fromEntries(new URL(request.url).searchParams))
    const result = await runReport(principal, report, query as ReportRunQuery)
    const file = reportCsv(result)

    return new Response(file.body, {
      headers: {
        ...NO_STORE,
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="${file.filename}"`,
        'x-request-id': requestId,
      },
    })
  } catch (error) {
    // The standard envelope — same code, same no-store, same request id — so a 403 on a download
    // reads like a 403 anywhere else and can be quoted from the log line.
    return errorResponse(error, requestId)
  }
}
