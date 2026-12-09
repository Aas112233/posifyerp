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
import { ReportChart } from "@/components/reports/report-chart";
import { ReportTable } from "@/components/reports/report-table";
import { formatValue } from "@/components/reports/format-value";
import { findReport, periodPresets } from "@/lib/reports/catalog";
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

function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-[11px] font-medium text-muted-foreground">
      {label}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-8 min-w-[132px] rounded-lg border border-input bg-card px-2 text-[12.5px] text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
      >
        <option value="">All</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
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
  const [payload, setPayload] = React.useState<{ url: string; result: ReportResult } | null>(null);
  const [failure, setFailure] = React.useState<{ url: string; message: string } | null>(null);
  const [nonce, setNonce] = React.useState(0);

  const queryString = React.useMemo(() => {
    const search = new URLSearchParams();
    for (const key of [...FILTER_KEYS, "group", "preset", "from", "to"]) {
      const value = searchParams?.get(key);
      if (value) search.set(key, value);
    }
    return search.toString();
  }, [searchParams]);

  const requestUrl = React.useMemo(() => {
    return `/api/reports/${reportId}${queryString ? `?${queryString}` : ""}`;
  }, [reportId, queryString]);

  React.useEffect(() => {
    if (!definition) return;
    const controller = new AbortController();

    fetch(requestUrl, { signal: controller.signal, headers: { accept: "application/json" } })
      .then(async (response) => {
        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? `Report failed with status ${response.status}`);
        }
        return (await response.json()) as ReportResult;
      })
      .then((result) => setPayload({ url: requestUrl, result }))
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setFailure({
          url: requestUrl,
          message: cause instanceof Error ? cause.message : "Could not load this report",
        });
      });

    return () => controller.abort();
  }, [requestUrl, definition, nonce]);

  const result = payload?.url === requestUrl ? payload.result : null;
  const error = failure?.url === requestUrl ? failure.message : "";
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
  const optionList = (key: FilterKey): { value: string; label: string }[] => {
    const values = options?.[key];
    if (!values) return [];
    if (key === "branch") return (values as { value: string; label: string }[]).map((branch) => branch);
    return (values as string[]).map((value) => ({ value, label: value }));
  };

  const hasFilters = FILTER_KEYS.some((key) => filterValue(key));
  const csvUrl = `${requestUrl}${requestUrl.includes("?") ? "&" : "?"}format=csv`;
  const periodTitle = result?.period.label ?? "";

  return (
    <div className="flex flex-col gap-3">
      <div className="print-head flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link
            href="/reports"
            className="inline-flex items-center gap-1 rounded-md text-[12px] font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
          >
            <ArrowLeftIcon className="size-3.5" aria-hidden />
            Reports
          </Link>
          <h1 className="mt-1 text-[19px] leading-tight font-semibold tracking-tight">{definition.title}</h1>
          <p className="mt-0.5 max-w-2xl text-[12.5px] text-muted-foreground">{definition.purpose}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Downloads must be plain anchors: <Link> would run the handler on prefetch. */}
          <Button variant="outline" size="sm" className="h-8" render={<a href={csvUrl} download />}>
            <DownloadIcon className="size-3.5" aria-hidden />
            Export CSV
          </Button>
          <Button variant="outline" size="sm" className="h-8" onClick={() => window.print()}>
            <PrinterIcon className="size-3.5" aria-hidden />
            Print
          </Button>
        </div>
      </div>

      <Panel className="no-print">
        <PanelBody className="flex flex-wrap items-end gap-3 py-4">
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

          {definition.dateField ? (
            <div className="flex items-end gap-2">
              <label className="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground">
                From
                <input
                  type="date"
                  value={from}
                  onChange={(event) => updateParams({ from: event.target.value })}
                  className="h-8 rounded-lg border border-input bg-card px-2 text-[12.5px] focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground">
                To
                <input
                  type="date"
                  value={to}
                  onChange={(event) => updateParams({ to: event.target.value })}
                  className="h-8 rounded-lg border border-input bg-card px-2 text-[12.5px] focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
                />
              </label>
            </div>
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
                        title={`Previous period: ${formatValue(tile.previous ?? 0, tile.format, tile.decimals)}`}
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
              {periodTitle}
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
