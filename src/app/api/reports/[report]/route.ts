import { runReport } from "@/lib/reports/engine";
import { csvFilename, reportToCsv } from "@/lib/reports/csv";
import { findReport } from "@/lib/reports/catalog";
import { parseReportRequest } from "@/lib/reports/query";
import { errorResponse } from "@/lib/server/http/envelope";
import { authorizeReports } from "@/lib/server/security/report-access";

// GET /api/reports/[report]?preset=30d|from=&to=&group=&branch=&staff=…
//   &register=&category=&method=&status=&format=json|csv
//
// Reads the query string, so this handler runs per request; no `dynamic`
// export is needed (and it is not supported with cacheComponents enabled).

const NO_STORE = { "cache-control": "private, no-store" };

function badRequest(message: string) {
  return Response.json({ error: message }, { status: 400, headers: NO_STORE });
}

export async function GET(request: Request, context: { params: Promise<{ report: string }> }) {
  // Identity first, before the report id is even looked at. Answering 404 for an unknown id
  // and 401 for a known one would make this endpoint a way to enumerate which reports exist
  // without being able to read any of them.
  try {
    await authorizeReports(request);
  } catch (error) {
    return errorResponse(error);
  }

  const { report: reportId } = await context.params;
  const report = findReport(reportId);

  if (!report) {
    return Response.json({ error: `Unknown report "${reportId}"` }, { status: 404, headers: NO_STORE });
  }

  const parsed = parseReportRequest(new URL(request.url), report);
  if (parsed.error) return badRequest(parsed.error);

  try {
    const result = runReport(report.id, parsed.query);

    if (parsed.format === "csv") {
      return new Response(reportToCsv(result), {
        status: 200,
        headers: {
          ...NO_STORE,
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="${csvFilename(result)}"`,
        },
      });
    }

    return Response.json(result, { headers: NO_STORE });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Report failed to run";
    return Response.json({ error: message }, { status: 500, headers: NO_STORE });
  }
}
