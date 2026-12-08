"use client";

import {
  BanknoteIcon,
  GaugeIcon,
  PiggyBankIcon,
  ReceiptIcon,
  Undo2Icon,
  WalletIcon,
  type LucideIcon,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { DeltaBadge, Sparkline, formatKpi } from "@/components/dashboard/chart-kit";
import type { DashboardSnapshot } from "@/lib/data/dashboard-analytics";
import { cn, formatCurrency, formatNumber } from "@/lib/utils";

const meta: Record<
  string,
  { icon: LucideIcon; color: string; tint: string; upIsGood: boolean }
> = {
  sales: {
    icon: BanknoteIcon,
    color: "var(--color-chart-1)",
    tint: "bg-blue-500/10 text-blue-600 dark:text-blue-300",
    upIsGood: true,
  },
  orders: {
    icon: ReceiptIcon,
    color: "var(--color-chart-2)",
    tint: "bg-violet-500/10 text-violet-600 dark:text-violet-300",
    upIsGood: true,
  },
  aov: {
    icon: WalletIcon,
    color: "var(--color-chart-6)",
    tint: "bg-cyan-500/10 text-cyan-600 dark:text-cyan-300",
    upIsGood: true,
  },
  profit: {
    icon: PiggyBankIcon,
    color: "var(--color-chart-3)",
    tint: "bg-teal-500/10 text-teal-600 dark:text-teal-300",
    upIsGood: true,
  },
  margin: {
    icon: GaugeIcon,
    color: "var(--color-chart-4)",
    tint: "bg-amber-500/10 text-amber-600 dark:text-amber-300",
    upIsGood: true,
  },
  returns: {
    icon: Undo2Icon,
    color: "var(--color-chart-5)",
    tint: "bg-rose-500/10 text-rose-600 dark:text-rose-300",
    upIsGood: false,
  },
};

export function KpiCards({ snapshot }: { snapshot: DashboardSnapshot }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      {snapshot.kpis.map((kpi, index) => {
        const config = meta[kpi.key];
        const Icon = config.icon;
        const isPercent = kpi.format === "percent";
        const display = isPercent
          ? `${kpi.value.toFixed(1)}%`
          : kpi.format === "number"
            ? formatNumber(Math.round(kpi.value))
            : formatCurrency(kpi.value);
        const previousDisplay = isPercent
          ? `${kpi.previous.toFixed(1)}%`
          : kpi.format === "number"
            ? formatNumber(Math.round(kpi.previous))
            : formatCurrency(kpi.previous);
        return (
          <Card
            key={kpi.key}
            className={cn(
              "card-hover animate-rise group relative gap-0 overflow-hidden py-0",
              "focus-within:ring-2 focus-within:ring-ring/40"
            )}
            style={{ animationDelay: `${index * 40}ms` }}
          >
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/40 to-transparent opacity-0 transition-opacity group-hover:opacity-100"
            />
            <div className="p-4">
              <div className="flex items-start justify-between gap-2">
                <span className={cn("grid size-8 place-items-center rounded-lg", config.tint)}>
                  <Icon className="size-4" aria-hidden />
                </span>
                <Sparkline
                  values={kpi.series}
                  color={config.color}
                  width={72}
                  height={28}
                  ariaLabel={`${kpi.label} trend over the selected period`}
                  className="mt-0.5 opacity-80 transition-opacity group-hover:opacity-100"
                />
              </div>

              <p className="mt-3 text-[12px] font-medium text-muted-foreground">{kpi.label}</p>
              <p
                className="mt-1 text-[21px] leading-none font-semibold tracking-tight tnum tabular-nums md:text-[23px]"
                title={display}
              >
                {formatKpi(kpi.value, kpi.format)}
              </p>

              <div className="mt-2 flex items-center gap-1.5">
                <DeltaBadge
                  value={kpi.delta}
                  suffix={isPercent ? " pp" : "%"}
                  positiveIsGood={kpi.positiveIsGood}
                  title={`${kpi.label}: ${display} now vs ${previousDisplay} previous period`}
                />
                <span className="truncate text-[11px] text-muted-foreground">vs prev. {snapshot.days}d</span>
              </div>
            </div>
            <span className="sr-only">
              {kpi.label}: {display},{" "}change{" "}
              {kpi.delta.toFixed(1)} {isPercent ? "percentage points" : "percent"} versus the previous {snapshot.days} days.
            </span>
          </Card>
        );
      })}
    </div>
  );
}
