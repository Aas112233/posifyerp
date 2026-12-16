import { apiRoute } from '@/lib/server/http/route'
import { reportCatalogQuerySchema } from '@/lib/server/contracts/reports'
import { assertReportFloor } from '@/lib/server/security/report-access'
import { listReports } from '@/lib/server/services/reports'

// GET /api/v1/reports — the catalogue, with this caller's entitlements on every line.
//
// There is no `permission:` on this route, and it is not an open door: the floor
// (`assertReportFloor`) refuses anyone holding none of the five reporting grants, and the refusal
// names the roles that hold one. A single `permission:` string cannot express "any of five".
//
// The response is not the same for two signed-in people, and that is the design. Every entry
// carries `allowed`, the grant that unlocks it and the roles holding that grant, so a locked line
// tells the operator who to ask instead of quietly not existing. Listing is no privilege beyond
// running one report — the titles and dimensions of a shop's own reporting are not a secret; the
// figures are, and no figure is in this response.
export const GET = apiRoute(
  { search: reportCatalogQuerySchema, rate: { scope: 'report-catalogue', limit: 60, windowMs: 60_000 } },
  async ({ principal }) => {
    await assertReportFloor(principal)
    const catalogue = await listReports(principal)
    return {
      data: catalogue,
      meta: {
        reports: catalogue.reports.length,
        runnable: catalogue.reports.filter((report) => report.allowed).length,
        maxPeriodDays: catalogue.maxPeriodDays,
      },
    }
  },
)
