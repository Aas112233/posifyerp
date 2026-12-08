"use client";

import Link from "next/link";
import { ChevronRightIcon, ScaleIcon } from "lucide-react";
import { Panel, PanelBody, PanelDivider, PanelHeader } from "@/components/dashboard/panel";
import { DeltaBadge } from "@/components/dashboard/chart-kit";
import { Badge } from "@/components/ui/badge";
import { billsDue } from "@/lib/data/mock";
import type { DashboardSnapshot } from "@/lib/data/dashboard-analytics";
import { cn, formatCurrency, formatDayLabel } from "@/lib/utils";

export function FinancialSummary({ snapshot }: { snapshot: DashboardSnapshot }) {
  const { rows, netProfit, margin } = snapshot.financial;
  const byKey = Object.fromEntries(rows.map((row) => [row.key, row]));
  const cogs = Math.abs(byKey.cogs?.value ?? 0);
  const opex = Math.abs(byKey.opex?.value ?? 0);
  const other = Math.abs(byKey.other?.value ?? 0);
  const net = Math.max(0, netProfit);
  const total = cogs + opex + other + net || 1;

  const segments = [
    { key: "cogs", label: "Cost of sales", value: cogs, color: "var(--color-muted-foreground)", opacity: 0.35 },
    { key: "opex", label: "Operating expenses", value: opex, color: "var(--color-chart-4)", opacity: 0.85 },
    { key: "other", label: "Other", value: other, color: "var(--color-chart-5)", opacity: 0.6 },
    { key: "net", label: "Net profit", value: net, color: "var(--color-chart-3)", opacity: 1 },
  ];

  return (
    <Panel className="animate-rise">
      <PanelHeader
        icon={<ScaleIcon className="size-3.5" aria-hidden />}
        title="Profit & loss"
        description={`${snapshot.rangeLabel} · where each dollar of revenue went`}
        action={
          <Badge
            variant={margin >= 10 ? "success" : margin >= 0 ? "warning" : "destructive"}
            className="h-6 px-2 text-[11px] tnum"
          >
            {margin.toFixed(1)}% net margin
          </Badge>
        }
      />

      <PanelBody className="pt-3">
        <div className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-muted">
          {segments.map((segment) => (
            <span
              key={segment.key}
              title={`${segment.label}: ${formatCurrency(segment.value)}`}
              style={{
                width: `${(segment.value / total) * 100}%`,
                background: segment.color,
                opacity: segment.opacity,
              }}
              className="h-full first:rounded-l-full last:rounded-r-full"
            />
          ))}
        </div>

        <dl className="mt-4 space-y-0.5">
          {rows.map((row) => {
            const negative = row.value < 0;
            const isNet = row.key === "net";
            return (
              <div
                key={row.key}
                className={cn(
                  "flex items-center justify-between gap-3 rounded-lg px-1.5 py-1.5 text-[12.5px]",
                  row.emphasis && "bg-muted/50",
                  isNet && "mt-1"
                )}
              >
                <dt className={cn("flex min-w-0 items-center gap-2", row.emphasis ? "font-medium" : "text-muted-foreground")}>
                  <span className="truncate" title={row.hint}>
                    {row.label}
                  </span>
                  {row.hint ? (
                    <span className="hidden shrink-0 text-[10.5px] text-muted-foreground/70 sm:inline">
                      {row.share}% of revenue
                    </span>
                  ) : null}
                </dt>
                <dd className="flex shrink-0 items-center gap-2">
                  <DeltaBadge
                    value={row.delta}
                    suffix="%"
                    positiveIsGood={row.key !== "opex" && row.key !== "cogs"}
                    className="hidden sm:inline-flex"
                  />
                  <span
                    className={cn(
                      "w-[92px] text-right tnum tabular-nums",
                      row.emphasis ? "font-semibold" : "font-medium",
                      negative && "text-rose-600 dark:text-rose-400",
                      isNet && netProfit < 0 && "text-rose-600 dark:text-rose-400",
                      isNet && netProfit >= 0 && "text-emerald-600 dark:text-emerald-400"
                    )}
                  >
                    {formatCurrency(row.value)}
                  </span>
                </dd>
              </div>
            );
          })}
        </dl>

        <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
          Net profit is {formatCurrency(netProfit)} for the period, {netProfit >= snapshot.financial.previousNet ? "up" : "down"}{" "}
          {formatCurrency(Math.abs(netProfit - snapshot.financial.previousNet))} versus the previous period at the same
          cost structure.
        </p>
      </PanelBody>

      <PanelDivider />

      <PanelBody className="pt-4">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[12px] font-semibold">Bills due soon</h3>
          <span className="text-[11px] text-muted-foreground">{billsDue.length} within 7 days</span>
        </div>
        <ul className="space-y-1.5">
          {billsDue.map((bill) => (
            <li
              key={bill.id}
              className={cn(
                "flex items-center justify-between gap-3 rounded-lg border px-2.5 py-2",
                bill.status === "overdue" ? "border-rose-500/25 bg-rose-500/[0.04]" : "border-border/70"
              )}
            >
              <div className="min-w-0">
                <p className="truncate text-[12.5px] font-medium">{bill.supplier}</p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {bill.billNo} · due {formatDayLabel(bill.dueAt)}
                </p>
              </div>
              <div className="text-right">
                <p className="text-[12.5px] font-medium tnum tabular-nums">{formatCurrency(bill.amount)}</p>
                <Badge
                  variant={bill.status === "overdue" ? "destructive" : "warning"}
                  className="mt-0.5 h-4 px-1.5 text-[9.5px]"
                >
                  {bill.status === "overdue" ? "Overdue" : "Due soon"}
                </Badge>
              </div>
            </li>
          ))}
        </ul>
        <Link
          href="/purchases/bills"
          className="mt-2.5 inline-flex items-center gap-1 rounded-md text-[12px] font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
        >
          Review payables <ChevronRightIcon className="size-3.5" aria-hidden />
        </Link>
      </PanelBody>
    </Panel>
  );
}
