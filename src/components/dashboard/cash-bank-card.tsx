"use client";

import Link from "next/link";
import { ArrowRightIcon, BanknoteIcon, LandmarkIcon, TruckIcon, WalletIcon } from "lucide-react";
import { Panel, PanelBody, PanelHeader } from "@/components/dashboard/panel";
import { cashPositions } from "@/lib/data/mock";
import type { DashboardSnapshot } from "@/lib/data/dashboard-analytics";
import { cn, formatCurrency } from "@/lib/utils";

export function CashBankCard({ snapshot }: { snapshot: DashboardSnapshot }) {
  const total = cashPositions.cashOnHand + cashPositions.bank + cashPositions.inTransit;
  const rows = [
    {
      label: "Cash on hand",
      value: cashPositions.cashOnHand,
      icon: BanknoteIcon,
      hint: `${snapshot.pulse.openRegisters} open registers`,
      tone: "text-emerald-600 dark:text-emerald-400",
    },
    {
      label: "Bank accounts",
      value: cashPositions.bank,
      icon: LandmarkIcon,
      hint: "Commercial Bank A/C",
      tone: cashPositions.bank < 0 ? "text-rose-600 dark:text-rose-400" : "",
    },
    {
      label: "In transit to bank",
      value: cashPositions.inTransit,
      icon: TruckIcon,
      hint: "Clears in 1 business day",
      tone: cashPositions.inTransit < 0 ? "text-rose-600 dark:text-rose-400" : "",
    },
  ];
  const positive = Math.max(0, total);

  return (
    <Panel className="animate-rise">
      <PanelHeader
        icon={<WalletIcon className="size-3.5" aria-hidden />}
        title="Cash & bank"
        description="Live liquidity position across accounts"
      />
      <PanelBody className="flex flex-1 flex-col pt-3">
        <div className="flex items-end justify-between gap-2">
          <div>
            <p className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Total available</p>
            <p className="mt-1 text-[26px] leading-none font-semibold tracking-tight tnum tabular-nums">
              {formatCurrency(total)}
            </p>
          </div>
          <span className="rounded-full bg-muted px-2 py-1 text-[10.5px] text-muted-foreground">
            Updated now
          </span>
        </div>

        <div className="mt-3 flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-muted">
          {rows.map((row) => (
            <span
              key={row.label}
              title={`${row.label}: ${formatCurrency(row.value)}`}
              style={{
                width: `${Math.max(2, (Math.max(0, row.value) / Math.max(1, positive)) * 100)}%`,
              }}
              className={cn(
                "h-full",
                row.label === "Cash on hand" && "bg-emerald-500/80",
                row.label === "Bank accounts" && "bg-[var(--color-chart-1)]",
                row.label === "In transit to bank" && "bg-[var(--color-chart-4)]/70"
              )}
            />
          ))}
        </div>

        <ul className="mt-3 space-y-2">
          {rows.map((row) => (
            <li key={row.label} className="flex items-center justify-between gap-3 text-[12.5px]">
              <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
                <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-muted/70">
                  <row.icon className="size-3.5" aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-foreground">{row.label}</span>
                  <span className="block truncate text-[10.5px] text-muted-foreground">{row.hint}</span>
                </span>
              </span>
              <span className={cn("shrink-0 font-medium tnum tabular-nums", row.tone)}>
                {formatCurrency(row.value)}
              </span>
            </li>
          ))}
        </ul>

        <div className="mt-3 rounded-lg bg-muted/60 px-2.5 py-2 text-[11.5px] leading-relaxed text-muted-foreground">
          <span className="font-medium text-foreground">{formatCurrency(snapshot.pulse.cashOnHand)}</span> expected in
          open drawers, with a {formatCurrency(snapshot.pulse.largestVariance)} variance awaiting approval.
        </div>

        <Link
          href="/accounting/cash-bank"
          className="mt-auto inline-flex items-center gap-1 pt-3 rounded-md text-[12px] font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
        >
          Reconcile accounts <ArrowRightIcon className="size-3.5" aria-hidden />
        </Link>
      </PanelBody>
    </Panel>
  );
}
