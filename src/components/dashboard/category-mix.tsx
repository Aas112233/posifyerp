"use client";

import * as React from "react";
import Link from "next/link";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip as ReTooltip } from "recharts";
import { ArrowUpRightIcon, PieChartIcon } from "lucide-react";
import { Panel, PanelBody, PanelHeader } from "@/components/dashboard/panel";
import { ChartTooltip, DeltaBadge } from "@/components/dashboard/chart-kit";
import type { DashboardSnapshot } from "@/lib/data/dashboard-analytics";
import { cn, formatCompact, formatCurrency } from "@/lib/utils";

export function CategoryMix({ snapshot }: { snapshot: DashboardSnapshot }) {
  const [active, setActive] = React.useState<number | null>(null);
  const slices = snapshot.categories;
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const focused = active !== null ? slices[active] : null;
  const leader = [...slices].sort((a, b) => b.share - a.share)[0];
  const centerValue = focused ? focused.value : total;
  const centerLabel = Math.abs(centerValue) >= 10_000 ? formatCompact(centerValue) : formatCurrency(centerValue);

  return (
    <Panel className="animate-rise">
      <PanelHeader
        icon={<PieChartIcon className="size-3.5" aria-hidden />}
        title="Revenue by category"
        description={`${snapshot.rangeLabel} · share of net revenue`}
        action={
          <Link
            href="/reports"
            className="inline-flex items-center gap-1 rounded-md text-[12px] font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
          >
            Details <ArrowUpRightIcon className="size-3.5" aria-hidden />
          </Link>
        }
      />

      <PanelBody className="pt-2">
        <div className="relative mx-auto h-[188px] w-[188px]">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart accessibilityLayer>
              <ReTooltip
                content={
                  <ChartTooltip
                    valueFormat={(value) => formatCurrency(value)}
                    footer={(rows) => {
                      const row = rows[0];
                      const name = String(row?.name ?? "");
                      const slice = slices.find((item) => item.name === name);
                      if (!slice) return null;
                      return (
                        <div className="flex items-center justify-between gap-4">
                          <span className="text-muted-foreground">vs previous</span>
                          <DeltaBadge value={slice.delta} />
                        </div>
                      );
                    }}
                  />
                }
              />
              <Pie
                data={slices}
                dataKey="value"
                nameKey="name"
                innerRadius={62}
                outerRadius={88}
                paddingAngle={2}
                cornerRadius={4}
                strokeWidth={0}
                onMouseEnter={(_, index) => setActive(index)}
                onMouseLeave={() => setActive(null)}
              >
                {slices.map((slice, index) => (
                  <Cell
                    key={slice.name}
                    fill={slice.color}
                    opacity={active === null || active === index ? 1 : 0.32}
                    className="transition-opacity duration-200"
                  />
                ))}
              </Pie>
            </PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="max-w-[112px] truncate text-[10.5px] font-medium tracking-wide text-muted-foreground uppercase">
              {focused ? focused.name : "Total revenue"}
            </span>
            <span className="mt-0.5 text-lg font-semibold tracking-tight tnum tabular-nums">
              {centerLabel}
            </span>
            <span className="text-[11px] text-muted-foreground">
              {focused ? `${focused.share}% of sales` : snapshot.rangeLabel.toLowerCase()}
            </span>
          </div>
        </div>

        <ul className="mt-3 space-y-0.5" aria-label="Revenue share by category">
          {slices.map((slice, index) => (
            <li key={slice.name}>
              <button
                type="button"
                onMouseEnter={() => setActive(index)}
                onMouseLeave={() => setActive(null)}
                onFocus={() => setActive(index)}
                onBlur={() => setActive(null)}
                aria-label={`${slice.name}: ${formatCurrency(slice.value)}, ${slice.share}% of revenue, ${
                  slice.delta >= 0 ? "up" : "down"
                } ${Math.abs(slice.delta)}% versus the previous period`}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none",
                  active === index ? "bg-muted/80" : "hover:bg-muted/60"
                )}
              >
                <span
                  aria-hidden
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ background: slice.color }}
                />
                <span className="min-w-0 flex-1 truncate text-[12.5px]">{slice.name}</span>
                <span className="w-10 text-right text-[11px] text-muted-foreground tnum tabular-nums">
                  {slice.share}%
                </span>
                <span className="w-[74px] text-right text-[12px] font-medium tnum tabular-nums">
                  {formatCurrency(slice.value)}
                </span>
                <DeltaBadge value={slice.delta} className="w-[52px] justify-center" />
              </button>
            </li>
          ))}
        </ul>

        <p className="mt-2.5 rounded-lg bg-muted/60 px-2.5 py-2 text-[11.5px] leading-relaxed text-muted-foreground">
          <span className="font-medium text-foreground">{leader.name}</span> leads with {leader.share}% of revenue.
          The top three categories account for{" "}
          <span className="font-medium text-foreground">
            {Math.round(
              slices
                .slice()
                .sort((a, b) => b.share - a.share)
                .slice(0, 3)
                .reduce((sum, slice) => sum + slice.share, 0)
            )}
            %
          </span>{" "}
          of sales.
        </p>
      </PanelBody>
    </Panel>
  );
}
