"use client";

import * as React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as ReTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChartTooltip } from "@/components/shared/chart-kit";
import { Panel, PanelBody, PanelHeader } from "@/components/shared/panel";
import { formatAxisValue, formatChartValue, formatValue, valueAsNumber } from "@/components/reports/format-value";
import type { ReportColumn, ReportResult, ValueFormat } from "@/lib/reports/types";

type Chart = NonNullable<ReportResult["chart"]>;

const PIE_COLORS = [
  "var(--color-chart-1)",
  "var(--color-chart-2)",
  "var(--color-chart-3)",
  "var(--color-chart-4)",
  "var(--color-chart-5)",
  "var(--color-chart-6)",
];

function formatFor(columns: ReportColumn[], key: string): ValueFormat {
  return columns.find((column) => column.key === key)?.format ?? "number";
}

function decimalsFor(columns: ReportColumn[], key: string): number {
  return columns.find((column) => column.key === key)?.decimals ?? 2;
}

/**
 * Renders whatever shape the report spec asks for. Axis ticks, tooltips and the
 * legend all read the measure's own format, so a currency series never shows a
 * bare number.
 */
export function ReportChart({
  chart,
  columns,
  periodLabel,
}: {
  chart: Chart;
  columns: ReportColumn[];
  periodLabel: string;
}) {
  const names = React.useMemo(
    () => Object.fromEntries(chart.series.map((series) => [series.measure, series.label])),
    [chart.series]
  );

  // Each series is formatted with its own measure's format and precision.
  const valueFormat = React.useCallback(
    (value: number, key: string) => formatChartValue(value, formatFor(columns, key), decimalsFor(columns, key)),
    [columns]
  );

  const isPie = chart.type === "pie";
  const interval = Math.max(0, Math.ceil(chart.data.length / 9) - 1);
  const primary = chart.series[0];
  const primaryFormat = formatFor(columns, primary.measure);
  const usesRightAxis = chart.series.some((series) => series.axis === "right");

  // Recharts places bars and points with numbers, so the series get a numeric view of the same
  // rows to be drawn. Nothing reads an amount out of this array: the legend below prints the
  // measure's own string, and so do the table, the tiles and the CSV. A measure the period cannot
  // answer is drawn as nothing rather than as a bar of `NaN` height.
  const plotData = React.useMemo(
    () =>
      chart.data.map((point) => {
        const row: Record<string, string | number> = { label: point.label ?? "" };
        for (const series of chart.series) row[series.measure] = valueAsNumber(point[series.measure]) ?? 0;
        return row;
      }),
    [chart.data, chart.series]
  );

  const total = plotData.reduce((sum, point) => sum + Number(point[primary.measure] ?? 0), 0);

  return (
    <Panel className="animate-rise">
      <PanelHeader
        title={chart.label}
        description={periodLabel}
        action={
          isPie ? null : (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {chart.series.map((series) => (
                <span key={series.measure} className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                  <span aria-hidden className="size-2 rounded-full" style={{ background: series.color }} />
                  {series.label}
                </span>
              ))}
            </div>
          )
        }
      />
      <PanelBody className="pt-3">
        {chart.data.length === 0 ? (
          <p className="py-16 text-center text-[13px] text-muted-foreground">
            No rows in this period. Widen the date range or clear a filter.
          </p>
        ) : isPie ? (
          <div className="flex flex-col gap-4 md:flex-row md:items-center">
            <div className="relative mx-auto h-[210px] w-[210px] shrink-0">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart accessibilityLayer>
                  <ReTooltip
                    content={<ChartTooltip names={names} valueFormat={(value) => formatChartValue(value, primaryFormat)} />}
                  />
                  <Pie
                    data={plotData}
                    dataKey={primary.measure}
                    nameKey="label"
                    innerRadius={68}
                    outerRadius={98}
                    paddingAngle={2}
                    cornerRadius={4}
                    strokeWidth={0}
                  >
                    {chart.data.map((point, index) => (
                      <Cell key={String(point.label)} fill={PIE_COLORS[index % PIE_COLORS.length]} />
                    ))}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-[10.5px] font-medium tracking-wide text-muted-foreground uppercase">Total</span>
                <span className="text-[17px] font-semibold tracking-tight tnum">
                  {formatChartValue(total, primaryFormat, 0)}
                </span>
              </div>
            </div>

            <ul className="min-w-0 flex-1 space-y-1">
              {chart.data.map((point, index) => {
                const numeric = valueAsNumber(point[primary.measure]);
                const value = point[primary.measure] ?? "";
                const share = numeric === null || total === 0 ? 0 : (numeric / total) * 100;
                return (
                  <li key={String(point.label)} className="flex items-center gap-2 text-[12.5px]">
                    <span
                      aria-hidden
                      className="size-2.5 shrink-0 rounded-full"
                      style={{ background: PIE_COLORS[index % PIE_COLORS.length] }}
                    />
                    <span className="min-w-0 flex-1 truncate" title={String(point.label)}>
                      {String(point.label)}
                    </span>
                    <span className="w-12 text-right text-[11px] text-muted-foreground tnum">{share.toFixed(1)}%</span>
                    <span className="w-[86px] text-right font-medium tnum">
                      {formatValue(value, primaryFormat, 0)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : (
          <div className="h-[280px] w-full" role="img" aria-label={`${chart.label} for ${periodLabel}`}>
            <ResponsiveContainer width="100%" height="100%">
              {chart.type === "line" ? (
                <LineChart data={plotData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} accessibilityLayer>
                  <CartesianGrid strokeDasharray="4 6" stroke="var(--color-border)" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tickLine={false}
                    axisLine={false}
                    interval={interval}
                    minTickGap={10}
                    tickMargin={10}
                    fontSize={11}
                    tick={{ fill: "var(--color-muted-foreground)" }}
                  />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    width={62}
                    fontSize={11}
                    tickFormatter={(value: number) => formatAxisValue(value, primaryFormat)}
                    tick={{ fill: "var(--color-muted-foreground)" }}
                  />
                  <ReTooltip
                    cursor={{ stroke: "var(--color-border)", strokeDasharray: "4 4" }}
                    content={<ChartTooltip names={names} valueFormat={valueFormat} />}
                  />
                  {chart.series.map((series) => (
                    <Line
                      key={series.measure}
                      type="monotone"
                      dataKey={series.measure}
                      name={series.label}
                      stroke={series.color}
                      strokeWidth={2.2}
                      dot={false}
                      activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--color-card)" }}
                      animationDuration={500}
                    />
                  ))}
                </LineChart>
              ) : chart.type === "composed" ? (
                <ComposedChart data={plotData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} accessibilityLayer>
                  <CartesianGrid strokeDasharray="4 6" stroke="var(--color-border)" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tickLine={false}
                    axisLine={false}
                    interval={interval}
                    minTickGap={10}
                    tickMargin={10}
                    fontSize={11}
                    tick={{ fill: "var(--color-muted-foreground)" }}
                  />
                  <YAxis
                    yAxisId="left"
                    tickLine={false}
                    axisLine={false}
                    width={62}
                    fontSize={11}
                    tickFormatter={(value: number) => formatAxisValue(value, primaryFormat)}
                    tick={{ fill: "var(--color-muted-foreground)" }}
                  />
                  {usesRightAxis ? (
                    <YAxis
                      yAxisId="right"
                      orientation="right"
                      tickLine={false}
                      axisLine={false}
                      width={46}
                      fontSize={11}
                      tick={{ fill: "var(--color-muted-foreground)" }}
                    />
                  ) : null}
                  <ReTooltip
                    cursor={{ fill: "var(--color-muted)", opacity: 0.5 }}
                    content={<ChartTooltip names={names} valueFormat={valueFormat} />}
                  />
                  {chart.series.map((series) =>
                    series.axis === "right" ? (
                      <Line
                        key={series.measure}
                        yAxisId="right"
                        type="monotone"
                        dataKey={series.measure}
                        name={series.label}
                        stroke={series.color}
                        strokeWidth={2}
                        dot={false}
                      />
                    ) : (
                      <Bar
                        key={series.measure}
                        yAxisId="left"
                        dataKey={series.measure}
                        name={series.label}
                        fill={series.color}
                        radius={[3, 3, 0, 0]}
                        maxBarSize={26}
                      />
                    )
                  )}
                </ComposedChart>
              ) : (
                <BarChart data={plotData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} accessibilityLayer>
                  <CartesianGrid strokeDasharray="4 6" stroke="var(--color-border)" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tickLine={false}
                    axisLine={false}
                    interval={interval}
                    minTickGap={8}
                    tickMargin={10}
                    fontSize={11}
                    tick={{ fill: "var(--color-muted-foreground)" }}
                  />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    width={62}
                    fontSize={11}
                    tickFormatter={(value: number) => formatAxisValue(value, primaryFormat)}
                    tick={{ fill: "var(--color-muted-foreground)" }}
                  />
                  <ReTooltip
                    cursor={{ fill: "var(--color-muted)", opacity: 0.5 }}
                    content={<ChartTooltip names={names} valueFormat={valueFormat} />}
                  />
                  {chart.series.map((series) => (
                    <Bar
                      key={series.measure}
                      dataKey={series.measure}
                      name={series.label}
                      fill={series.color}
                      radius={[3, 3, 0, 0]}
                      maxBarSize={28}
                    />
                  ))}
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
        )}
      </PanelBody>
    </Panel>
  );
}
