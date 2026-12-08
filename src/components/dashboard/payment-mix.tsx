"use client";

import * as React from "react";
import { CreditCardIcon } from "lucide-react";
import { Panel, PanelBody, PanelHeader } from "@/components/dashboard/panel";
import { DeltaBadge } from "@/components/dashboard/chart-kit";
import type { DashboardSnapshot } from "@/lib/data/dashboard-analytics";
import { cn, formatCurrency } from "@/lib/utils";

export function PaymentMix({ snapshot }: { snapshot: DashboardSnapshot }) {
  const [active, setActive] = React.useState<string | null>(null);
  const methods = snapshot.payments;
  const digital = methods
    .filter((method) => method.name !== "Cash")
    .reduce((sum, method) => sum + method.share, 0);

  return (
    <Panel className="animate-rise">
      <PanelHeader
        icon={<CreditCardIcon className="size-3.5" aria-hidden />}
        title="Payment methods"
        description="How customers paid in this period"
      />
      <PanelBody className="flex flex-1 flex-col pt-3">
        <div
          className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-muted"
          role="img"
          aria-label={`Payment mix: ${methods.map((method) => `${method.name} ${method.share}%`).join(", ")}`}
        >
          {methods.map((method) => (
            <span
              key={method.name}
              onMouseEnter={() => setActive(method.name)}
              onMouseLeave={() => setActive(null)}
              title={`${method.name}: ${method.share}% · ${formatCurrency(method.value)}`}
              style={{
                width: `${method.share}%`,
                background: method.color,
                opacity: active && active !== method.name ? 0.45 : 1,
              }}
              className="h-full cursor-default transition-all duration-200 first:rounded-l-full last:rounded-r-full"
            />
          ))}
        </div>

        <ul className="mt-3 space-y-1.5">
          {methods.map((method) => (
            <li
              key={method.name}
              onMouseEnter={() => setActive(method.name)}
              onMouseLeave={() => setActive(null)}
              className={cn(
                "flex items-center gap-2 rounded-lg px-1.5 py-1 text-[12.5px] transition-colors",
                active === method.name ? "bg-muted/70" : ""
              )}
            >
              <span aria-hidden className="size-2.5 rounded-full" style={{ background: method.color }} />
              <span className="min-w-0 flex-1 truncate">{method.name}</span>
              <span className="text-[11px] text-muted-foreground tnum tabular-nums">{method.share}%</span>
              <span className="w-[72px] text-right font-medium tnum tabular-nums">
                {formatCurrency(method.value)}
              </span>
              <DeltaBadge value={method.delta} className="w-[52px] justify-center" />
            </li>
          ))}
        </ul>

        <div className="mt-auto pt-3">
          <div className="rounded-lg border border-border/70 bg-muted/40 px-2.5 py-2 text-[11.5px] leading-relaxed">
            <span className="font-medium">{Math.round(digital)}%</span>{" "}
            <span className="text-muted-foreground">
              of tender is now non-cash. Reconcile card and mobile-money settlements daily to keep the bank
              account matched.
            </span>
          </div>
        </div>
      </PanelBody>
    </Panel>
  );
}
