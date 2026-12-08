"use client";

import * as React from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  ResponsiveContainer,
  Tooltip as ReTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { TrendingUpIcon } from "lucide-react";
import { Panel, PanelBody, PanelHeader } from "@/components/dashboard/panel";
import {
  ChartTooltip,
  DeltaBadge,
  LegendToggle,
  SegmentedControl,
  formatAxis,
} from "@/components/dashboard/chart-kit";
import type { DashboardSnapshot, TrendPoint } from "@/lib/data/dashboard-analytics";
import { cn, formatCompact, formatCurrency, formatNumber } from "@/lib/utils";

type Metric = "revenue" | "orders" | "profit";

const METRICS: {
  value: Metric;
  label: string;
  key: keyof TrendPoint;
  prevKey: keyof TrendPoint;
  color: string;
  format: (value: number) => string;
  axis: (value: number) => string;
}[] = [
  {
    value: "revenue",
    label: "Revenue",
    key: "sales",
    prevKey: "previousSales",
    color: "var(--color-chart-1)",
    format: (value) => formatCurrency(value),
    axis: formatAxis,
  },
  {
    value: "orders",
    label: "Orders",
    key: "orders",
    prevKey: "previousOrders",
    color: "var(--color-chart-2)",
    format: (value) => `${formatNumber(Math.round(value))} orders`,
    axis: (value) => formatNumber(Math.round(value)),
  },
  {
    value: "profit",
    label: "Profit",
    key: "profit",
    prevKey: "previousProfit",
    color: "var(--color-chart-3)",
    format: (value) => formatCurrency(value),
    axis: formatAxis,
  },
];

export function SalesOverviewChart({ snapshot }: { snapshot: DashboardSnapshot }) {
  const [metric, setMetric] = React.useState<Metric>("revenue");
  const [hidden, setHidden] = React.useState<Record<string, boolean>>({ target: true });
  const config = METRICS.find((item) => item.value === metric) ?? METRICS[0];

  const total = snapshot.series.reduce((sum, point) => sum + Number(point[config.key] ?? 0), 0);
  const previousTotal = snapshot.series.reduce((sum, point) => sum + Number(point[config.prevKey] ?? 0), 0);
  const delta = previousTotal ? ((total - previousTotal) / Math.abs(previousTotal)) * 100 : 0;
  const average = total / Math.max(1, snapshot.series.length);
  const peak = snapshot.series.reduce(
    (best, point) => (Number(point[config.key]) > Number(best[config.key]) ? point : best),
    snapshot.series[0]
  );

  const interval = Math.max(0, Math.ceil(snapshot.series.length / 8) - 1);
  const gradientId = `trend-${metric}`;
  const toggle = (key: string) => setHidden((state) => ({ ...state, [key]: !state[key] }));

  const isCurrency = metric !== "orders";
  const axisFormat = metric === "revenue" || metric === "profit" ? (value: number) => formatCompact(value) : config.axis;

  return (
    <Panel className="animate-rise">
      <PanelHeader
        icon={<TrendingUpIcon className="size-3.5" aria-hidden />}
        title="Sales performance"
        description={`${snapshot.branchLabel} · ${snapshot.rangeLabel.toLowerCase()} compared with the previous period`}
        action={
          <SegmentedControl
            ariaLabel="Choose metric"
            options={METRICS.map((item) => ({ value: item.value, label: item.label }))}
            value={metric}
            onChange={setMetric}
          />
        }
      />

      <PanelBody className="pb-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
              {config.label}
            </p>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-[28px] leading-none font-semibold tracking-tight tnum tabular-nums">
                {metric === "orders" ? formatNumber(Math.round(total)) : formatCurrency(total)}
              </span>
              <DeltaBadge value={delta} size="md" title="Change versus the previous period" />
            </div>
          </div>
          <dl className="flex items-center gap-5 text-right">
            <div>
              <dt className="text-[11px] text-muted-foreground">Avg / day</dt>
              <dd className="text-sm font-medium tnum tabular-nums">
                {metric === "orders" ? formatNumber(Math.round(average)) : formatCurrency(average)}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Peak day</dt>
              <dd className="text-sm font-medium tnum tabular-nums">
                {metric === "orders"
                  ? formatNumber(Math.round(Number(peak[config.key])))
                  : formatCompact(Number(peak[config.key]))}
              </dd>
              <dd className="text-[10.5px] text-muted-foreground">{peak.label}</dd>
            </div>
          </dl>
        </div>

        <div className="mt-4 h-[260px] w-full" role="img" aria-label={`${config.label} trend for ${snapshot.branchLabel}, ${snapshot.rangeLabel}`}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={snapshot.series} margin={{ top: 8, right: 8, left: -6, bottom: 0 }} accessibilityLayer>
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={config.color} stopOpacity={0.3} />
                  <stop offset="70%" stopColor={config.color} stopOpacity={0.06} />
                  <stop offset="100%" stopColor={config.color} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="4 6" stroke="var(--color-border)" vertical={false} />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                interval={interval}
                minTickGap={12}
                tickMargin={10}
                fontSize={11}
                tick={{ fill: "var(--color-muted-foreground)" }}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={58}
                fontSize={11}
                tickMargin={6}
                tickFormatter={axisFormat}
                tick={{ fill: "var(--color-muted-foreground)" }}
              />
              <ReTooltip
                cursor={{ stroke: "var(--color-border)", strokeWidth: 1, strokeDasharray: "4 4" }}
                content={
                  <ChartTooltip
                    names={{
                      [String(config.key)]: config.label,
                      [String(config.prevKey)]: "Previous period",
                      target: "Target",
                    }}
                    valueFormat={(value) =>
                      isCurrency ? formatCurrency(value) : `${formatNumber(Math.round(value))} orders`
                    }
                    heading={undefined}
                    footer={(rows) => {
                      const current = Number(rows.find((row) => row.dataKey === config.key)?.value ?? 0);
                      const previous = Number(rows.find((row) => row.dataKey === config.prevKey)?.value ?? 0);
                      if (!previous) return null;
                      const change = ((current - previous) / Math.abs(previous)) * 100;
                      return (
                        <div className="flex items-center justify-between gap-4">
                          <span className="text-muted-foreground">vs previous</span>
                          <span
                            className={cn(
                              "font-medium tnum",
                              change >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                            )}
                          >
                            {change >= 0 ? "+" : ""}
                            {change.toFixed(1)}%
                          </span>
                        </div>
                      );
                    }}
                  />
                }
                labelFormatter={(value, payload) =>
                  payload?.[0]?.payload?.fullLabel ? String(payload[0].payload.fullLabel) : String(value)
                }
              />
              <Area
                type="monotone"
                dataKey={config.key}
                name={config.label}
                stroke={config.color}
                strokeWidth={2.4}
                fill={`url(#${gradientId})`}
                activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--color-card)" }}
                dot={false}
                animationDuration={600}
              />
              <Line
                type="monotone"
                dataKey={config.prevKey}
                name="Previous period"
                stroke="var(--color-muted-foreground)"
                strokeWidth={1.6}
                strokeDasharray="5 4"
                dot={false}
                hide={hidden.previous}
                animationDuration={600}
              />
              <Line
                type="monotone"
                dataKey="target"
                name="Target"
                stroke="var(--color-chart-4)"
                strokeWidth={1.4}
                strokeDasharray="2 3"
                dot={false}
                hide={hidden.target}
                animationDuration={600}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
          <LegendToggle
            items={[
              { key: "current", label: config.label, color: config.color },
              { key: "previous", label: "Previous period", color: "var(--color-muted-foreground)", dashed: true },
              { key: "target", label: "Target", color: "var(--color-chart-4)", dashed: true },
            ]}
            hidden={hidden}
            onToggle={(key) => {
              if (key === "current") return;
              toggle(key);
            }}
          />
          <span className="text-[11px] text-muted-foreground">
            Click a legend item to show or hide that series
          </span>
        </div>
      </PanelBody>
    </Panel>
  );
}
