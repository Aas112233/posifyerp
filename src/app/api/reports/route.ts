import { periodPresets, reportGroups, reports } from "@/lib/reports/catalog";
import { getWarehouse } from "@/lib/reports/warehouse";

// GET /api/reports — the machine-readable catalogue the hub and any external
// consumer can list before running a report.

export function GET() {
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
