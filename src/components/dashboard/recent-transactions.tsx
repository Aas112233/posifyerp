"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowUpRightIcon, ReceiptTextIcon, SearchIcon } from "lucide-react";
import { Panel, PanelBody, PanelHeader } from "@/components/dashboard/panel";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/shared/status-badge";
import type { DashboardSnapshot } from "@/lib/data/dashboard-analytics";
import { cn, formatCurrency } from "@/lib/utils";

export function RecentTransactions({ snapshot }: { snapshot: DashboardSnapshot }) {
  const [query, setQuery] = React.useState("");
  const [method, setMethod] = React.useState<string>("all");

  const transactions = snapshot.transactions;
  const methods = ["all", ...Array.from(new Set(transactions.map((item) => item.method)))];

  const filtered = transactions.filter((item) => {
    const matchesMethod = method === "all" || item.method === method;
    const haystack = `${item.reference} ${item.customer} ${item.staffName}`.toLowerCase();
    return matchesMethod && haystack.includes(query.trim().toLowerCase());
  });

  return (
    <Panel className="animate-rise">
      <PanelHeader
        icon={<ReceiptTextIcon className="size-3.5" aria-hidden />}
        title="Recent transactions"
        description="Every ticket at the tills today, newest first"
        action={
          <Link
            href="/sales"
            className="inline-flex items-center gap-1 rounded-md text-[12px] font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
          >
            All sales <ArrowUpRightIcon className="size-3.5" aria-hidden />
          </Link>
        }
      />

      <div className="flex flex-wrap items-center gap-2 px-5 pt-3">
        <div className="relative min-w-[168px] flex-1 sm:max-w-[240px]">
          <SearchIcon className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search reference or customer"
            aria-label="Search transactions"
            className="h-8 rounded-lg bg-muted/50 pl-8 text-[12px] ring-1 ring-transparent focus-visible:bg-card"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter by payment method">
          {methods.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={method === option}
              onClick={() => setMethod(option)}
              className={cn(
                "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none",
                method === option
                  ? "border-primary/30 bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:bg-muted"
              )}
            >
              {option === "all" ? "All methods" : option}
            </button>
          ))}
        </div>
      </div>

      <PanelBody className="mt-1 overflow-x-auto px-0 pt-2 pb-2 scroll-thin">
        <table className="w-full min-w-[660px] border-collapse text-[12.5px]">
          <caption className="sr-only">Recent point-of-sale transactions</caption>
          <thead>
            <tr className="text-left text-[10.5px] font-medium tracking-wide text-muted-foreground uppercase">
              <th scope="col" className="px-5 py-2 font-medium">Time</th>
              <th scope="col" className="px-3 py-2 font-medium">Reference</th>
              <th scope="col" className="px-3 py-2 font-medium">Customer</th>
              <th scope="col" className="px-3 py-2 font-medium">Method</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Amount</th>
              <th scope="col" className="px-5 py-2 text-right font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((item) => (
              <tr
                key={item.id}
                className="border-t border-border/60 transition-colors hover:bg-muted/40"
              >
                <td className="px-5 py-2.5 whitespace-nowrap text-muted-foreground tnum tabular-nums">{item.time}</td>
                <td className="px-3 py-2.5">
                  <span className="flex items-center gap-2">
                    <span
                      aria-hidden
                      className={cn(
                        "size-1.5 rounded-full",
                        item.kind === "sale" && "bg-emerald-500",
                        item.kind === "return" && "bg-amber-500",
                        item.kind === "void" && "bg-rose-500"
                      )}
                    />
                    <span className="font-mono text-[11.5px] tracking-tight">{item.reference}</span>
                  </span>
                </td>
                <td className="max-w-[180px] truncate px-3 py-2.5">
                  {item.customer}
                  <span className="ml-1.5 text-[10.5px] text-muted-foreground">{item.staffName}</span>
                </td>
                <td className="px-3 py-2.5">
                  <Badge variant="secondary" className="h-5 px-1.5 text-[10.5px] font-normal">
                    {item.method}
                  </Badge>
                </td>
                <td className="px-3 py-2.5 text-right font-medium tnum tabular-nums">{formatCurrency(item.amount)}</td>
                <td className="px-5 py-2.5 text-right">
                  <StatusBadge status={item.status.toLowerCase()} className="h-5 px-1.5 text-[10px]" />
                </td>
              </tr>
            ))}
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-5 py-8 text-center text-[12.5px] text-muted-foreground">
                  No transactions match this filter.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </PanelBody>

      <div className="flex items-center justify-between border-t border-border/70 px-5 py-2.5 text-[11px] text-muted-foreground">
        <span>
          Showing {filtered.length} of {transactions.length} transactions
        </span>
        <span className="tnum tabular-nums">
          Total {formatCurrency(filtered.reduce((sum, item) => sum + item.amount, 0))}
        </span>
      </div>
    </Panel>
  );
}
