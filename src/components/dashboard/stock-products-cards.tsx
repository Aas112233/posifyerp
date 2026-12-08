"use client";

import Link from "next/link";
import { ArrowUpRightIcon, PackageSearchIcon, TriangleAlertIcon } from "lucide-react";
import { Panel, PanelBody, PanelHeader } from "@/components/dashboard/panel";
import { DeltaBadge } from "@/components/dashboard/chart-kit";
import { Badge } from "@/components/ui/badge";
import type { DashboardSnapshot } from "@/lib/data/dashboard-analytics";
import { cn, formatCurrency, formatNumber } from "@/lib/utils";

export function LowStockCard({ snapshot }: { snapshot: DashboardSnapshot }) {
  const items = snapshot.lowStock;
  const outCount = items.filter((item) => item.status === "out").length;
  const toOrder = items.reduce((sum, item) => sum + item.toOrder, 0);

  return (
    <Panel className="animate-rise">
      <PanelHeader
        icon={<TriangleAlertIcon className="size-3.5" aria-hidden />}
        title="Running low"
        description="Furthest below reorder point first"
        badge={
          <Badge variant="warning" className="h-5 px-1.5 text-[10px]">
            {items.length} SKUs
          </Badge>
        }
        action={
          <Link
            href="/inventory/low-stock"
            className="inline-flex items-center gap-1 rounded-md text-[12px] font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
          >
            Reorder <ArrowUpRightIcon className="size-3.5" aria-hidden />
          </Link>
        }
      />

      <PanelBody className="flex flex-1 flex-col pt-3">
        <ul className="flex-1 space-y-1">
          {items.map((item) => {
            const ratio = Math.min(100, (item.onHand / Math.max(1, item.reorderPoint)) * 100);
            return (
              <li key={item.id} className="rounded-lg px-1.5 py-1.5 transition-colors hover:bg-muted/50">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[12.5px] font-medium" title={item.name}>
                      {item.name}
                    </p>
                    <p className="text-[10.5px] text-muted-foreground">
                      {item.sku} · reorder at {formatNumber(item.reorderPoint)}
                      {item.incoming > 0 ? ` · ${item.incoming} incoming` : ""}
                    </p>
                  </div>
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium tnum",
                      item.status === "out"
                        ? "bg-rose-500/10 text-rose-700 dark:text-rose-300"
                        : "bg-amber-500/10 text-amber-700 dark:text-amber-300"
                    )}
                  >
                    {item.status === "out" ? "Out" : `${item.coverageDays}d left`}
                  </span>
                </div>
                <div className="mt-1.5 flex items-center gap-2">
                  <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn(
                        "h-full rounded-full",
                        item.status === "out" ? "bg-rose-500" : "bg-amber-500"
                      )}
                      style={{ width: `${Math.max(2, ratio)}%` }}
                    />
                  </div>
                  <span className="w-14 text-right text-[10.5px] text-muted-foreground tnum tabular-nums">
                    {formatNumber(item.onHand)} on hand
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
        <div className="mt-3 flex items-center justify-between rounded-lg bg-muted/60 px-2.5 py-2 text-[11.5px]">
          <span className="text-muted-foreground">
            {outCount > 0 ? `${outCount} item${outCount > 1 ? "s" : ""} out of stock` : "Nothing is out of stock"}
          </span>
          <span className="font-medium tnum tabular-nums">{formatNumber(toOrder)} units to order</span>
        </div>
      </PanelBody>
    </Panel>
  );
}

export function TopProductsCard({ snapshot }: { snapshot: DashboardSnapshot }) {
  const products = snapshot.products;
  const maxRevenue = Math.max(...products.map((product) => product.revenue), 1);

  return (
    <Panel className="animate-rise">
      <PanelHeader
        icon={<PackageSearchIcon className="size-3.5" aria-hidden />}
        title="Top products"
        description={`${snapshot.rangeLabel} · ranked by revenue`}
        action={
          <Link
            href="/products"
            className="inline-flex items-center gap-1 rounded-md text-[12px] font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
          >
            Catalog <ArrowUpRightIcon className="size-3.5" aria-hidden />
          </Link>
        }
      />

      <PanelBody className="pt-3">
        <ol className="space-y-2.5">
          {products.map((product, index) => (
            <li key={product.id} className="group">
              <div className="flex items-start gap-2.5">
                <span
                  className={cn(
                    "grid size-6 shrink-0 place-items-center rounded-md text-[11px] font-semibold tnum",
                    index === 0
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground"
                  )}
                >
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="line-clamp-1 text-[12.5px] font-medium" title={product.name}>
                      {product.name}
                    </p>
                    <span className="shrink-0 text-[12px] font-medium tnum tabular-nums">
                      {formatCurrency(product.revenue)}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center justify-between gap-2">
                    <p className="truncate text-[10.5px] text-muted-foreground">
                      {product.category} · {formatNumber(product.units)} units
                    </p>
                    <DeltaBadge value={product.delta} />
                  </div>
                  <div className="mt-1 flex h-1 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-[var(--color-chart-1)]/70 transition-all duration-500 group-hover:bg-[var(--color-chart-1)]"
                      style={{ width: `${(product.revenue / maxRevenue) * 100}%` }}
                    />
                  </div>
                </div>
              </div>
            </li>
          ))}
        </ol>
        <p className="mt-3 rounded-lg bg-muted/60 px-2.5 py-2 text-[11.5px] leading-relaxed text-muted-foreground">
          Top 5 products drive{" "}
          <span className="font-medium text-foreground">
            {Math.round(products.reduce((sum, product) => sum + product.share, 0))}%
          </span>{" "}
          of revenue. Keep them in stock and merchandised at eye level.
        </p>
      </PanelBody>
    </Panel>
  );
}
