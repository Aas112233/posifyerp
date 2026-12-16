// The Reports screens' window onto `/api/v1/reports`.
//
// The types are mirrored from `src/lib/server/services/reports.ts` rather than imported because
// that module is `server-only`, and shared with the client through `lib/reports/types.ts` — the
// contract both sides compile against.
//
// MONEY IS A STRING AND STAYS ONE
//   Every figure is `numeric` text straight out of Postgres's own sum. Nothing here parses a
//   total into a number to add it up: the browser is allowed to compare figures for sorting and
//   to draw a bar, and `formatValue` groups the digits out of the string for everything the
//   operator reads. See `lib/api/client.ts` for why a money value that passes through a float is
//   the one conversion this application refuses.

import { apiRequest, buildQuery } from './client'
import type { ReportCatalogue, ReportResult } from '@/lib/reports/types'

/** The filters a report may accept. Empty or absent means "not filtered". */
export type ReportFilterParams = {
  preset?: string
  from?: string
  to?: string
  /** The dimension to group by, named `group` because that is the word the screen uses. */
  group?: string
  branch?: string
  staff?: string
  register?: string
  category?: string
  method?: string
  status?: string
}

export async function getReportCatalogue(options: { signal?: AbortSignal } = {}): Promise<ReportCatalogue> {
  const { data } = await apiRequest<ReportCatalogue>('/api/v1/reports', { signal: options.signal })
  return data
}

export async function runReport(
  reportId: string,
  params: ReportFilterParams,
  options: { signal?: AbortSignal } = {},
): Promise<ReportResult> {
  const { data } = await apiRequest<ReportResult>(
    `/api/v1/reports/${encodeURIComponent(reportId)}${buildQuery(clean(params))}`,
    { signal: options.signal },
  )
  return data
}

/** The CSV link. A plain anchor, because a <Link> would run the export on prefetch. */
export function reportCsvUrl(reportId: string, params: ReportFilterParams): string {
  return `/api/v1/reports/${encodeURIComponent(reportId)}/csv${buildQuery(clean(params))}`
}

/**
 * Empty strings dropped.
 *
 * The screen keeps one state object for "no filter chosen", and `?staff=` would arrive at the
 * contract as an empty string where a uuid belongs — a 422 the operator would read as a broken
 * picker rather than as their own cleared choice.
 */
function clean(params: ReportFilterParams): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(params).map(([key, value]) => [key, value ? String(value) : undefined]),
  ) as Record<string, string | undefined>
}
