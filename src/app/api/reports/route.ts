import { periodPresets, reportGroups, reports } from "@/lib/reports/catalog";
import { getWarehouse } from "@/lib/reports/warehouse";
import { errorResponse } from "@/lib/server/http/envelope";
import { authorizeReports } from "@/lib/server/security/report-access";

// GET /api/reports — the machine-readable catalogue the hub and any external
// consumer can list before running a report.
//
// This route used to answer anyone who could reach the port. The figures were the demo
// warehouse rather than the shop's books, which made it harmless in practice and still wrong
// in principle: a route with no identity in front of it is a route that will one day hand
// real numbers to a stranger, and by then somebody has built a client that assumes no login.
// Who may ask is decided once, for both report endpoints, in `security/report-access.ts`.

export async function GET(request: Request) {
  try {
    await authorizeReports(request);
  } catch (error) {
    // The one error envelope, even here: a caller who reaches an older route must still get
    // the same failure shape they get from /api/v1.
    return errorResponse(error);
  }

  const warehouse = getWarehouse();

  return Response.json({
    data: {
      anchor: warehouse.anchor,
      from: warehouse.from,
      to: warehouse.to,
      days: warehouse.days,
      saleLines: warehouse.sales.length,
    },
    periodPresets,
    groups: reportGroups,
    reports: reports.map((report) => ({
      id: report.id,
      title: report.title,
      purpose: report.purpose,
      group: report.group,
      source: report.source,
      periodFilterable: Boolean(report.dateField),
      dimensions: report.dimensions.map(({ key, label }) => ({ key, label })),
      measures: report.measures.map(({ key, label, format }) => ({ key, label, format })),
      headline: report.headline,
      filters: report.filters ?? [],
      hasChart: Boolean(report.chart),
    })),
  });
}
