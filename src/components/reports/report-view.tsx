"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircleIcon,
  ArrowLeftIcon,
  DownloadIcon,
  PrinterIcon,
  RefreshCwIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { DeltaBadge, SegmentedControl } from "@/components/shared/chart-kit";
import { Panel, PanelBody, PanelHeader } from "@/components/shared/panel";
import { FilterSelect } from "@/components/shared/filter-select";
import { DatePicker } from "@/components/shared/date-picker";
import { PageHeader } from "@/components/layout/page-header";
import { ReportChart } from "@/components/reports/report-chart";
import { ReportTable } from "@/components/reports/report-table";
import { formatValue } from "@/components/reports/format-value";
import { findReport, periodPresets } from "@/lib/reports/catalog";
import { reportCsvUrl, runReport, type ReportFilterParams } from "@/lib/api/reports";
import type { ReportResult } from "@/lib/reports/types";

const FILTER_KEYS = ["branch", "staff", "register", "category", "method", "status"] as const;
type FilterKey = (typeof FILTER_KEYS)[number];

const LABELS: Record<FilterKey, string> = {
  branch: "Branch",
  staff: "Cashier",
  register: "Register",
  category: "Category",
  method: "Payment",
  status: "Status",
};

function SkeletonRows({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-hidden>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="h-9 animate-pulse rounded-lg bg-muted/70" />
      ))}
    </div>
  );
}

export function ReportView() {
  const params = useParams<{ report: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const reportId = params?.report ?? "";
  const definition = findReport(reportId);

  // Status is derived from what has arrived for the *current* URL, so a filter
  // change shows the loading state without an extra setState in an effect.
  const [payload, setPayload] = React.useState<{ key: string; result: ReportResult } | null>(null);
  const [failure, setFailure] = React.useState<{ key: string; message: string } | null>(null);
  const [nonce, setNonce] = React.useState(0);

  // One object carries every filter the URL holds, and it is the only place this screen decides
  // what a query parameter means. The run request and the CSV link are both built from it, so an
  // exported file can never be of a different report than the one on the screen.
  const filters = React.useMemo<ReportFilterParams>(() => {
    const read = (key: string) => searchParams?.get(key) ?? undefined;
    return {
      preset: read("preset"),
      from: read("from"),
      to: read("to"),
      group: read("group"),
      branch: read("branch"),
      staff: read("staff"),
      register: read("register"),
      category: read("category"),
      method: read("method"),
      status: read("status"),
    };
  }, [searchParams]);

  // The identity of one answer: the report plus the filters that produced it. A filter change or a
  // refresh has a different key, and an answer still arriving under the old key is ignored instead
  // of being shown as though it matched the controls above it.
  const requestKey = React.useMemo(
    () => `${reportId}?${JSON.stringify(Object.entries(filters).filter(([, value]) => value))}`,
    [reportId, filters]
  );

  React.useEffect(() => {
    if (!definition) return;
    const controller = new AbortController();

    runReport(reportId, filters, { signal: controller.signal })
      .then((next) => setPayload({ key: requestKey, result: next }))
      .catch((cause: unknown) => {
        // Abandoned because the operator moved on: the next answer wins, and a refusal for a
        // request nobody is waiting for any more is noise rather than news.
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setFailure({
          key: requestKey,
          // The API's own words, carried verbatim: a 403 here names the grant and the roles that
          // hold it, and a 422 names the window that was too wide.
          message: cause instanceof Error ? cause.message : "Could not load this report",
        });
      });

    return () => controller.abort();
  }, [reportId, filters, requestKey, definition, nonce]);

  const result = payload?.key === requestKey ? payload.result : null;
  const error = failure?.key === requestKey ? failure.message : "";
  const status: "loading" | "ready" | "error" = error ? "error" : result ? "ready" : "loading";

  const updateParams = React.useCallback(
    (changes: Record<string, string>) => {
      const search = new URLSearchParams(searchParams?.toString() ?? "");
      for (const [key, value] of Object.entries(changes)) {
        if (value) search.set(key, value);
        else search.delete(key);
      }
      // Changing an explicit range overrides the preset and vice versa.
      if ("preset" in changes) {
        search.delete("from");
        search.delete("to");
      }
      if ("from" in changes || "to" in changes) search.delete("preset");
      router.replace(`/reports/${reportId}${search.size ? `?${search}` : ""}`);
    },
    [router, searchParams, reportId]
  );

  if (!definition) {
    return (
      <Panel>
        <PanelHeader title="Report not found" description={`“${reportId}” is not in the report catalogue.`} />
        <PanelBody>
          <Button variant="outline" size="sm" render={<Link href="/reports" />}>
            <ArrowLeftIcon className="size-3.5" aria-hidden />
            Back to reports
          </Button>
        </PanelBody>
      </Panel>
    );
  }

  const activePreset = searchParams?.get("preset") ?? "";
  const from = searchParams?.get("from") ?? "";
  const to = searchParams?.get("to") ?? "";
  const group = result?.dimension.key ?? definition.dimensions[0].key;
  const options = result?.filterOptions;

  const filterValue = (key: FilterKey) => searchParams?.get(key) ?? "";
  // Every option list arrives from the server as `{ value, label }`: `value` is the id (or enum
  // label) the run endpoint accepts, `label` is what the operator reads. The screen never turns a
  // label back into a filter, so two cashiers with one name cannot collapse into one row.
  const optionList = (key: FilterKey): { value: string; label: string }[] => options?.[key] ?? [];

  const hasFilters = FILTER_KEYS.some((key) => filterValue(key));
  const csvUrl = reportCsvUrl(reportId, filters);
  // A position report has no period, and a heading that names one would be a claim the engine
  // did not make.
  const periodTitle = result?.period?.label ?? "";

  return (
    <div className="flex flex-col gap-3">
      <div className="print-head flex flex-col gap-1">
        <Link
          href="/reports"
          className="inline-flex w-fit items-center gap-1 rounded-md text-[12px] font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
        >
          <ArrowLeftIcon className="size-3.5" aria-hidden />
          Reports
        </Link>
        <PageHeader
          className="pb-0"
          title={definition.title}
          description={definition.purpose}
          actions={
            <>
              {/* Downloads must be plain anchors: <Link> would run the handler on prefetch. */}
              <Button variant="outline" size="sm" className="h-8" render={<a href={csvUrl} download />}>
                <DownloadIcon className="size-3.5" aria-hidden />
                Export CSV
              </Button>
              <Button variant="outline" size="sm" className="h-8" onClick={() => window.print()}>
                <PrinterIcon className="size-3.5" aria-hidden />
                Print
              </Button>
            </>
          }
        />
      </div>

      <Panel className="no-print">
        <PanelBody className="flex flex-wrap items-end gap-3 py-4">
          {/* A position report has no period control at all: a picker that the run endpoint would
              ignore is a control that lies about what the figures mean. */}
          {definition.dateField ? (
            <>
              <div className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-muted-foreground">Period</span>
                <SegmentedControl
                  ariaLabel="Reporting period"
                  size="md"
                  className="h-8"
                  options={periodPresets.map((preset) => ({ value: preset.key, label: preset.label }))}
                  value={activePreset || "30d"}
                  onChange={(preset) => updateParams({ preset })}
                />
              </div>

              <div className="flex items-end gap-2">
                <label className="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground" htmlFor="report-from">
                  From
                  <DatePicker
                    id="report-from"
                    value={from}
                    onChange={(value) => updateParams({ from: value })}
                    className="h-8 w-auto min-w-[142px] justify-between px-2 text-[12.5px]"
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground" htmlFor="report-to">
                  To
                  <DatePicker
                    id="report-to"
                    value={to}
                    onChange={(value) => updateParams({ to: value })}
                    className="h-8 w-auto min-w-[142px] justify-between px-2 text-[12.5px]"
                  />
                </label>
              </div>
            </>
          ) : (
            <p className="text-[11.5px] text-muted-foreground">
              Position report — always shows the current balance, the period does not apply.
            </p>
          )}

          <div className="flex flex-wrap items-end gap-3">
            <FilterSelect
              label="Group by"
              value={group}
              options={definition.dimensions.map((dimension) => ({ value: dimension.key, label: dimension.label }))}
              onChange={(value) => updateParams({ group: value })}
            />
            {(definition.filters ?? []).map((key) =>
              key === "branch" || optionList(key).length > 0 ? (
                <FilterSelect
                  key={key}
                  label={LABELS[key]}
                  value={filterValue(key)}
                  options={optionList(key)}
                  onChange={(value) => updateParams({ [key]: value })}
                />
              ) : null
            )}
          </div>

          {hasFilters ? (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 ml-auto"
              onClick={() => updateParams(Object.fromEntries(FILTER_KEYS.map((key) => [key, ""])))}
            >
              Clear filters
            </Button>
          ) : null}
        </PanelBody>
      </Panel>

      <p className="sr-only" aria-live="polite">
        {status === "loading" ? "Loading report" : status === "error" ? `Report error: ${error}` : `${definition.title} loaded`}
      </p>

      {status === "error" ? (
        <Panel>
          <PanelHeader
            icon={<AlertCircleIcon className="size-3.5" aria-hidden />}
            title="This report could not be loaded"
            description={error}
          />
          <PanelBody>
            <Button size="sm" variant="outline" onClick={() => setNonce((value) => value + 1)}>
              <RefreshCwIcon className="size-3.5" aria-hidden />
              Try again
            </Button>
          </PanelBody>
        </Panel>
      ) : null}

      {status === "loading" && definition.headline.length > 0 ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {definition.headline.slice(0, 4).map((key) => (
              <Panel key={key}>
                <PanelBody className="py-4">
                  <div className="h-3 w-20 animate-pulse rounded-full bg-muted/70" />
                  <div className="mt-2 h-6 w-28 animate-pulse rounded-md bg-muted/70" />
                </PanelBody>
              </Panel>
            ))}
          </div>
          <Panel>
            <PanelBody>
              <SkeletonRows />
            </PanelBody>
          </Panel>
        </>
      ) : null}

      {status === "ready" && result ? (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {result.summary.map((tile) => (
              <Panel key={tile.key}>
                <PanelBody className="py-4">
                  <p className="text-[11.5px] font-medium text-muted-foreground">{tile.label}</p>
                  <p className="mt-1 text-[21px] leading-none font-semibold tracking-tight tnum tabular-nums">
                    {formatValue(tile.value, tile.format, tile.decimals)}
                  </p>
                  {tile.delta === null ? (
                    <p className="mt-1.5 text-[11px] text-muted-foreground">
                      {tile.previous === null ? "No comparison period" : "No change data"}
                    </p>
                  ) : (
                    <p className="mt-1.5 flex items-center gap-1.5">
                      <DeltaBadge
                        value={tile.delta}
                        suffix={tile.format === "percent" ? " pp" : "%"}
                        title={`Previous period: ${formatValue(tile.previous ?? "", tile.format, tile.decimals)}`}
                      />
                      <span className="text-[11px] text-muted-foreground">vs previous</span>
                    </p>
                  )}
                </PanelBody>
              </Panel>
            ))}
          </section>

          {result.chart ? <ReportChart chart={result.chart} columns={result.columns} periodLabel={periodTitle} /> : null}

          <ReportTable
            columns={result.columns}
            rows={result.rows}
            totals={result.totals}
            progressBar={definition.progressBar}
            note={`${result.meta.sourceRows.toLocaleString("en-US")} source rows`}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-muted-foreground">
            <p className="max-w-3xl">
              {periodTitle || "Position report — the balance as it stands now, not a period"}
              {result.comparisonPeriod
                ? ` · compared with ${result.comparisonPeriod.from} → ${result.comparisonPeriod.to}`
                : ""}
              {Object.values(result.appliedFilters).filter(Boolean).length
                ? ` · filters: ${Object.values(result.appliedFilters).filter(Boolean).join(", ")}`
                : ""}
            </p>
            {result.meta.note ? <p className="max-w-2xl">{result.meta.note}</p> : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
