"use client";

import * as React from "react";
import Link from "next/link";
import {
  BanknoteIcon,
  ChevronRightIcon,
  DownloadIcon,
  FileWarningIcon,
  TriangleAlertIcon,
  VaultIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { KpiCards } from "@/components/dashboard/kpi-cards";
import { SalesOverviewChart } from "@/components/dashboard/sales-overview-chart";
import { CategoryMix } from "@/components/dashboard/category-mix";
import { PaymentMix } from "@/components/dashboard/payment-mix";
import { CashBankCard } from "@/components/dashboard/cash-bank-card";
import { BranchPerformance } from "@/components/dashboard/branch-performance";
import { RecentTransactions } from "@/components/dashboard/recent-transactions";
import { InsightsPanel } from "@/components/dashboard/insights-panel";
import { BusyHours } from "@/components/dashboard/busy-hours";
import { LowStockCard, TopProductsCard } from "@/components/dashboard/stock-products-cards";
import { FinancialSummary } from "@/components/dashboard/financial-summary";
import { HrWidgets } from "@/components/dashboard/hr-widgets";
import { SegmentedControl } from "@/components/dashboard/chart-kit";
import { billsDue, registers } from "@/lib/data/mock";
import { branchesStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import {
  buildDashboardSnapshot,
  ranges,
  type BranchKey,
  type DashboardSnapshot,
  type RangeKey,
} from "@/lib/data/dashboard-analytics";
import { cn, formatCurrency } from "@/lib/utils";

function periodLabel(firstIso?: string, lastIso?: string) {
  if (!firstIso || !lastIso) return "";
  const format = (iso: string, withYear: boolean) =>
    new Date(`${iso}T00:00:00.000Z`).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      ...(withYear ? { year: "numeric" as const } : {}),
      timeZone: "UTC",
    });
  return `${format(firstIso, false)} – ${format(lastIso, true)}`;
}

function exportSnapshot(snapshot: DashboardSnapshot) {
  const header = ["date", "net_sales", "orders", "gross_profit", "target"];
  const rows = snapshot.series.map((point) => [
    point.iso,
    point.sales.toFixed(2),
    String(point.orders),
    point.profit.toFixed(2),
    point.target.toFixed(2),
  ]);
  const csv = [header.join(","), ...rows.map((row) => row.join(","))].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `posify-${snapshot.branch}-${snapshot.range}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function PulseStrip({ snapshot }: { snapshot: DashboardSnapshot }) {
  const overdue = billsDue.filter((bill) => bill.status === "overdue").length;
  const items = [
    {
      key: "registers",
      icon: VaultIcon,
      label: "Registers",
      value: `${snapshot.pulse.openRegisters} of ${snapshot.pulse.totalRegisters} open`,
      hint: `${registers.filter((register) => register.status === "open").length} cashiers on tills`,
      href: "/sales/register-sessions",
      tone: "text-emerald-600 dark:text-emerald-400",
    },
    {
      key: "cash",
      icon: BanknoteIcon,
      label: "Drawer cash",
      value: formatCurrency(snapshot.pulse.cashOnHand),
      hint: `${formatCurrency(snapshot.pulse.largestVariance)} variance to approve`,
      href: "/accounting/cash-bank",
      tone: "text-foreground",
    },
    {
      key: "stock",
      icon: TriangleAlertIcon,
      label: "Low stock",
      value: `${snapshot.lowStock.length} SKUs`,
      hint: snapshot.lowStock.some((item) => item.status === "out")
        ? `${snapshot.lowStock.filter((item) => item.status === "out").length} out of stock`
        : "All items still selling",
      href: "/inventory/low-stock",
      tone: "text-amber-600 dark:text-amber-400",
    },
    {
      key: "bills",
      icon: FileWarningIcon,
      label: "Overdue bills",
      value: `${overdue} bill${overdue === 1 ? "" : "s"}`,
      hint: overdue ? "Supplier payment past due" : "Nothing past due",
      href: "/purchases/bills",
      tone: overdue ? "text-rose-600 dark:text-rose-400" : "text-foreground",
    },
  ];

  return (
    <div className="grid grid-cols-2 divide-border/70 overflow-hidden rounded-xl border border-border/70 bg-card/70 shadow-[var(--shadow-xs)] backdrop-blur-sm md:grid-cols-4 md:divide-x">
      {items.map((item) => (
        <Link
          key={item.key}
          href={item.href}
          className="group flex items-center gap-2.5 px-3.5 py-3 transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted/80 text-muted-foreground transition-colors group-hover:bg-primary/10 group-hover:text-primary">
            <item.icon className="size-4" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[10.5px] font-medium tracking-wide text-muted-foreground uppercase">
              {item.label}
            </span>
            <span className={cn("block truncate text-[13px] font-semibold tnum tabular-nums", item.tone)}>
              {item.value}
            </span>
            <span className="hidden truncate text-[10.5px] text-muted-foreground lg:block">{item.hint}</span>
          </span>
          <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5" aria-hidden />
        </Link>
      ))}
    </div>
  );
}

export function DashboardPage() {
  const [branch, setBranch] = React.useState<BranchKey>("all");
  const [range, setRange] = React.useState<RangeKey>("30d");
  const [now, setNow] = React.useState<Date | null>(null);

  React.useEffect(() => {
    // Read the clock after mount so the server markup and first client render match.
    const first = window.setTimeout(() => setNow(new Date()), 0);
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, []);

  const snapshot = React.useMemo(() => buildDashboardSnapshot(branch, range), [branch, range]);

  const periodText = periodLabel(snapshot.series[0]?.iso, snapshot.series[snapshot.series.length - 1]?.iso);
  const updated = now ? now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : "";

  // Store-backed so a warehouse created on the Warehouses screen filters the
  // dashboard as well.
  const branches = useCollection(branchesStore);
  const branchItems = [{ value: "all", label: "All branches" }, ...branches.map((item) => ({ value: item.id, label: item.name }))];

  return (
    <div className="flex flex-col gap-4 pb-2">
      {/* Page header — scope and controls only */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-[19px] leading-tight font-semibold tracking-tight">Dashboard</h1>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12.5px] text-muted-foreground">
            <span>{snapshot.branchLabel}</span>
            <span aria-hidden>·</span>
            <span className="tnum">{periodText}</span>
            {now ? (
              <>
                <span aria-hidden>·</span>
                <span>updated {updated}</span>
              </>
            ) : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            items={branchItems}
            value={branch}
            onValueChange={(value) => setBranch((value ?? "all") as BranchKey)}
          >
            <SelectTrigger size="sm" className="h-8 w-[148px]" aria-label="Filter by branch">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All branches</SelectItem>
              {branches.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <SegmentedControl
            ariaLabel="Choose reporting period"
            options={ranges.map((item) => ({ value: item.key, label: item.short, hint: item.label }))}
            value={range}
            onChange={setRange}
            size="md"
            className="h-8"
          />

          <Button
            variant="outline"
            size="sm"
            className="h-8"
            onClick={() => exportSnapshot(snapshot)}
            title="Download the daily series for this view as CSV"
          >
            <DownloadIcon className="size-3.5" aria-hidden />
            Export CSV
          </Button>
        </div>
      </div>

      <PulseStrip snapshot={snapshot} />

      <KpiCards snapshot={snapshot} />

      <div className="grid gap-3 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <SalesOverviewChart snapshot={snapshot} />
        </div>
        <InsightsPanel snapshot={snapshot} />
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <CategoryMix snapshot={snapshot} />
        <PaymentMix snapshot={snapshot} />
        <CashBankCard snapshot={snapshot} />
      </div>

      <BranchPerformance snapshot={snapshot} />

      <div className="grid gap-3 xl:grid-cols-5">
        <div className="xl:col-span-3">
          <RecentTransactions snapshot={snapshot} />
        </div>
        <div className="xl:col-span-2">
          <TopProductsCard snapshot={snapshot} />
        </div>
      </div>

      <div className="grid gap-3 xl:grid-cols-2">
        <FinancialSummary snapshot={snapshot} />
        <LowStockCard snapshot={snapshot} />
      </div>

      <BusyHours snapshot={snapshot} />

      <HrWidgets />
    </div>
  );
}
