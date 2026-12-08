"use client";

import * as React from "react";
import Link from "next/link";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as ReTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ArrowUpRightIcon, Building2Icon } from "lucide-react";
import { Panel, PanelBody, PanelHeader } from "@/components/dashboard/panel";
import { ChartTooltip, DeltaBadge, LegendToggle, formatAxis } from "@/components/dashboard/chart-kit";
import type { DashboardSnapshot } from "@/lib/data/dashboard-analytics";
import { cn, formatCurrency, formatNumber } from "@/lib/utils";

export function BranchPerformance({ snapshot }: { snapshot: DashboardSnapshot }) {
  const [showTarget, setShowTarget] = React.useState(true);
  const rows = snapshot.branch === "all" ? snapshot.branchRows : snapshot.branchRows.filter((row) => row.id === snapshot.branch);
  const chartData = rows.map((row) => ({
    name: row.name,
    sales: row.sales,
    target: row.target,
  }));
  const leader = [...snapshot.branchRows].sort((a, b) => b.sales - a.sales)[0];

  return (
    <Panel className="animate-rise">
      <PanelHeader
        icon={<Building2Icon className="size-3.5" aria-hidden />}
        title="Branch performance"
        description={`${snapshot.rangeLabel} · net sales against target`}
        action={
          <Link
            href="/reports"
            className="inline-flex items-center gap-1 rounded-md text-[12px] font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
          >
            Branch report <ArrowUpRightIcon className="size-3.5" aria-hidden />
          </Link>
        }
      />

      <PanelBody className="space-y-3 pt-3">
        <div
          className="h-[136px] w-full"
          role="img"
          aria-label={`Branch net sales versus target: ${rows
            .map((row) => `${row.name} ${formatCurrency(row.sales)} of ${formatCurrency(row.target)} target`)
            .join("; ")}`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={chartData}
              layout="vertical"
              margin={{ top: 4, right: 12, left: 4, bottom: 0 }}
              barGap={4}
              accessibilityLayer
            >
              <CartesianGrid strokeDasharray="4 6" stroke="var(--color-border)" horizontal={false} />
              <XAxis
                type="number"
                tickLine={false}
                axisLine={false}
                fontSize={11}
                tickFormatter={formatAxis}
                tick={{ fill: "var(--color-muted-foreground)" }}
              />
              <YAxis
                type="category"
                dataKey="name"
                tickLine={false}
                axisLine={false}
                width={92}
                fontSize={12}
                tick={{ fill: "var(--color-foreground)" }}
              />
              <ReTooltip
                cursor={{ fill: "var(--color-muted)", opacity: 0.5 }}
                content={
                  <ChartTooltip
                    names={{ sales: "Net sales", target: "Target" }}
                    valueFormat={(value) => formatCurrency(value)}
                    footer={(tooltipRows) => {
                      const sales = Number(tooltipRows.find((row) => row.dataKey === "sales")?.value ?? 0);
                      const target = Number(tooltipRows.find((row) => row.dataKey === "target")?.value ?? 0);
                      if (!target) return null;
                      const attainment = Math.round((sales / target) * 100);
                      return (
                        <div className="flex items-center justify-between gap-4">
                          <span className="text-muted-foreground">Attainment</span>
                          <span
                            className={cn(
                              "font-medium tnum",
                              attainment >= 100 ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"
                            )}
                          >
                            {attainment}%
                          </span>
                        </div>
                      );
                    }}
                  />
                }
              />
              <Bar
                dataKey="target"
                name="Target"
                fill="var(--color-muted-foreground)"
                fillOpacity={0.18}
                radius={[0, 5, 5, 0]}
                barSize={10}
                hide={!showTarget}
              />
              <Bar dataKey="sales" name="Net sales" fill="var(--color-chart-1)" radius={[0, 5, 5, 0]} barSize={10} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="space-y-2.5 border-t border-border/70 pt-3">
          {rows.map((row) => {
            const over = row.attainment >= 100;
            return (
              <div key={row.id} className="space-y-1.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-medium">{row.name}</span>
                    <DeltaBadge value={row.delta} title="Net sales versus the previous period" />
                    {row.id === leader.id && snapshot.branch === "all" ? (
                      <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                        Top branch
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-3 text-[11.5px] text-muted-foreground tnum tabular-nums">
                    <span>{formatNumber(row.orders)} orders</span>
                    <span className="text-border">|</span>
                    <span>{formatCurrency(row.aov)} AOV</span>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div
                    className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
                    role="progressbar"
                    aria-valuenow={Math.min(100, Math.round(row.attainment))}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={`${row.name} attainment`}
                  >
                    <div
                      className={cn(
                        "h-full rounded-full transition-all duration-500",
                        over ? "bg-emerald-500" : "bg-primary"
                      )}
                      style={{ width: `${Math.min(100, row.attainment)}%` }}
                    />
                  </div>
                  <span
                    className={cn(
                      "w-11 text-right text-[11.5px] font-medium tnum tabular-nums",
                      over ? "text-emerald-600 dark:text-emerald-400" : "text-foreground"
                    )}
                  >
                    {Math.round(row.attainment)}%
                  </span>
                  <span className="hidden w-[132px] text-right text-[11.5px] text-muted-foreground tnum tabular-nums sm:block">
                    {formatCurrency(row.sales)} / {formatCurrency(row.target)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <LegendToggle
            items={[
              { key: "sales", label: "Net sales", color: "var(--color-chart-1)" },
              { key: "target", label: "Target", color: "var(--color-muted-foreground)" },
            ]}
            hidden={{ target: !showTarget }}
            onToggle={() => setShowTarget((visible) => !visible)}
          />
          <span className="text-[11px] text-muted-foreground">
            Target is the daily plan summed across the selected period.
          </span>
        </div>
      </PanelBody>
    </Panel>
  );
}
