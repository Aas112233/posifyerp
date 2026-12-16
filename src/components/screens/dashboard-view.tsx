// Presentational half of the dashboard: every element once the snapshot exists.
//
// Split from the screen so the read is a server component (see `dashboard-screen.tsx`) and this
// file can stay a plain render with no hooks, no loading state and no fetch. That split is what
// lets the numbers be in the first HTML response instead of appearing after hydration.
//
// WHERE THE NUMBERS COME FROM
//   One snapshot from `dashboardSnapshot()`, read on the server. Nothing here is computed in the
//   browser: the server sums, the browser paints.
//
// WHAT IS DELIBERATELY ABSENT
//   No profit figure. Margin needs a valuation rule the schema has not settled, and a guess on a
//   dashboard is a decision a manager makes on it. Gross, tax and drawer cash are facts.
//
// EVERY FIGURE IS A STRING
//   `numeric(14,2)` values arrive as decimal strings and are formatted from the string
//   (`formatMoneyString`), never through a float. The only numbers parsed here are counts
//   and the geometry of the trend bars.

import Link from "next/link"
import {
  BanknoteIcon,
  ReceiptIcon,
  TrendingUpIcon,
  WalletIcon,
} from "lucide-react"
import { PageHeader } from "@/components/layout/page-header"
import { Panel, PanelBody, PanelHeader } from "@/components/dashboard/panel"
import { DeltaBadge } from "@/components/shared/chart-kit"
import { StatusBadge } from "@/components/shared/status-badge"
import type { DashboardSnapshot } from "@/lib/server/services/dashboard"
import { buttonVariants } from "@/components/ui/button"
import { cn, formatMoneyString } from "@/lib/utils"

const METHOD_LABEL: Record<string, string> = {
  cash: "Cash",
  card: "Card",
  mobile_money: "Mobile money",
  bank_transfer: "Bank transfer",
  gift_card: "Gift card",
}

const dayLabel = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric" })

const clockLabel = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })

/** A KPI card. `value` is a string on purpose: it is the figure the ledger holds. */
function Kpi({
  label,
  value,
  hint,
  icon: Icon,
  delta,
}: {
  label: string
  value: string
  hint?: string
  icon: React.ComponentType<{ className?: string }>
  delta?: { percent: number }
}) {
  return (
    <Panel>
      <PanelBody className="flex items-start justify-between gap-3 p-4">
        <div className="grid gap-1">
          <p className="text-xs tracking-wide text-muted-foreground uppercase">{label}</p>
          <p className="text-xl font-semibold tabular-nums">{value}</p>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
        <div className="grid justify-items-end gap-2">
          <span className="flex size-8 items-center justify-center rounded-lg border bg-muted/50 text-muted-foreground">
            <Icon className="size-4" />
          </span>
          {delta && <DeltaBadge value={delta.percent} positiveIsGood />}
        </div>
      </PanelBody>
    </Panel>
  )
}

function EmptyNote({ children }: { children: React.ReactNode }) {
  return <p className="px-1 py-6 text-center text-sm text-muted-foreground">{children}</p>
}

/** A share bar for the mix panels: the label carries the money, the bar carries the shape. */
function MixRow({ label, amount, share }: { label: string; amount: string; share: number }) {
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="truncate font-medium">{label}</span>
        <span className="tabular-nums text-muted-foreground">{formatMoneyString(amount)}</span>
      </div>
      <div className="h-1.5 rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-primary/70"
          style={{ width: `${Math.max(2, Math.min(100, share))}%` }}
        />
      </div>
    </div>
  )
}

/** A ghost link styled as a button — the shell's own pattern for "see all" affordances. */
function PanelLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}>
      {children}
    </Link>
  )
}

export function DashboardView({ snapshot }: { snapshot: DashboardSnapshot }) {
  const { takings, trend, paymentMix, categoryMix, busyHours, drawer, stockAlerts, recentSales } = snapshot
  const avgBasket = takings.transactions > 0 ? Number(takings.total) / takings.transactions : 0

  // The delta compares the latest FULL day against the one before it. Comparing today
  // (still running) against yesterday reads as a slump every morning — a lie of framing
  // rather than of data.
  const lastFull = trend.length >= 3 ? Number(trend[trend.length - 2].total) : null
  const dayBefore = trend.length >= 4 ? Number(trend[trend.length - 3].total) : null
  const deltaPercent =
    lastFull !== null && dayBefore !== null && dayBefore > 0 ? ((lastFull - dayBefore) / dayBefore) * 100 : undefined

  const peakDay = trend.reduce((best, point) => (Number(point.total) > Number(best.total) ? point : best), trend[0])
  const busiestHour = busyHours.reduce(
    (best, hour) => (Number(hour.total) > Number(best.total) ? hour : best),
    busyHours[0],
  )
  const mixTotal = paymentMix.reduce((sum, slice) => sum + Number(slice.amount), 0)

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Dashboard"
        description={
          snapshot.scope === "own"
            ? "Your counter's takings, drawer and alerts for today."
            : "This branch's takings, drawers and stock alerts for today."
        }
      />

      {/* Takings */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          label="Takings today"
          value={formatMoneyString(takings.total)}
          hint={`${takings.transactions} ${takings.transactions === 1 ? "sale" : "sales"} · tax ${formatMoneyString(takings.tax)}`}
          icon={BanknoteIcon}
        />
        <Kpi
          label="Transactions"
          value={String(takings.transactions)}
          hint="Completed sales today"
          icon={ReceiptIcon}
        />
        <Kpi
          label="Average basket"
          value={formatMoneyString(avgBasket.toFixed(2))}
          hint="Takings ÷ transactions"
          icon={TrendingUpIcon}
          delta={deltaPercent !== undefined ? { percent: deltaPercent } : undefined}
        />
        <Kpi
          label="Discounts given"
          value={formatMoneyString(takings.discount)}
          hint="Line and sale discounts, today"
          icon={WalletIcon}
        />
      </div>

      {/* Trend */}
      <Panel>
        <PanelHeader
          title="Last 14 days"
          description={
            peakDay && Number(peakDay.total) > 0
              ? `Best day ${dayLabel(peakDay.day)} · ${formatMoneyString(peakDay.total)}`
              : "No sales in this window yet."
          }
          action={
            <span className="text-xs tabular-nums text-muted-foreground">
              Today: {formatMoneyString(trend[trend.length - 1]?.total ?? "0")}
            </span>
          }
        />
        <PanelBody className="p-4 pt-3">
          {trend.every((point) => Number(point.total) === 0) ? (
            <EmptyNote>No sales in this window yet.</EmptyNote>
          ) : (
            <div className="flex items-end gap-1 sm:gap-1.5">
              {trend.map((point) => {
                const peak = Math.max(...trend.map((p) => Number(p.total)), 1)
                const height = Math.max(4, Math.round((Number(point.total) / peak) * 96))
                const isToday = point.day === trend[trend.length - 1]?.day
                return (
                  <div key={point.day} className="group relative flex min-w-0 flex-1 flex-col items-center gap-1.5">
                    <div
                      className={cn(
                        "w-full rounded-sm bg-primary/60 transition-colors group-hover:bg-primary",
                        isToday && "bg-primary",
                      )}
                      style={{ height }}
                    />
                    <span className="truncate text-[10px] text-muted-foreground">{dayLabel(point.day)}</span>
                    <span className="pointer-events-none absolute -top-9 z-10 hidden whitespace-nowrap rounded-md border bg-background px-2 py-1 text-xs tabular-nums shadow-sm group-hover:block">
                      {dayLabel(point.day)} · {formatMoneyString(point.total)} · {point.transactions}
                    </span>
                  </div>
                )
              })}
            </div>
          )}
        </PanelBody>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Payment mix */}
        <Panel>
          <PanelHeader title="How today was paid" />
          <PanelBody className="grid gap-3.5 p-4 pt-3">
            {paymentMix.length === 0 ? (
              <EmptyNote>No payments yet today.</EmptyNote>
            ) : (
              paymentMix.map((slice) => (
                <MixRow
                  key={slice.method}
                  label={`${METHOD_LABEL[slice.method] ?? slice.method} · ${slice.count}`}
                  amount={slice.amount}
                  share={mixTotal > 0 ? (Number(slice.amount) / mixTotal) * 100 : 0}
                />
              ))
            )}
          </PanelBody>
        </Panel>

        {/* Category mix */}
        <Panel>
          <PanelHeader title="What sold today" />
          <PanelBody className="grid gap-3.5 p-4 pt-3">
            {categoryMix.length === 0 ? (
              <EmptyNote>Nothing sold yet today.</EmptyNote>
            ) : (
              categoryMix.map((slice) => {
                const top = Number(categoryMix[0].amount) || 1
                return (
                  <MixRow
                    key={slice.category}
                    label={slice.category}
                    amount={slice.amount}
                    share={(Number(slice.amount) / top) * 100}
                  />
                )
              })
            )}
          </PanelBody>
        </Panel>

        {/* Busy hours */}
        <Panel>
          <PanelHeader
            title="Busy hours"
            description={
              busiestHour && Number(busiestHour.total) > 0
                ? `Peak ${String(busiestHour.hour).padStart(2, "0")}:00`
                : undefined
            }
          />
          <PanelBody className="p-4 pt-3">
            {busyHours.every((hour) => Number(hour.total) === 0) ? (
              <EmptyNote>Quiet so far today.</EmptyNote>
            ) : (
              <div className="flex h-28 items-end gap-0.5">
                {busyHours.map((hour) => {
                  const peak = Math.max(...busyHours.map((h) => Number(h.total)), 1)
                  const height = Math.max(3, Math.round((Number(hour.total) / peak) * 100))
                  return (
                    <div
                      key={hour.hour}
                      title={`${String(hour.hour).padStart(2, "0")}:00 · ${formatMoneyString(hour.total)} · ${hour.transactions}`}
                      className="min-w-0 flex-1 rounded-sm bg-primary/60"
                      style={{ height: `${height}%` }}
                    />
                  )
                })}
              </div>
            )}
            <p className="mt-2 text-center text-[10px] text-muted-foreground">
              Hours run 00–23, in the shop&apos;s timezone.
            </p>
          </PanelBody>
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Drawers */}
        <Panel>
          <PanelHeader
            title="Open drawers"
            description="What should be in the drawer now, from the ledger."
            action={<PanelLink href="/pos">Open the counter</PanelLink>}
          />
          <PanelBody className="grid gap-3 p-4 pt-3">
            {drawer.length === 0 ? (
              <EmptyNote>No drawer is open at this branch.</EmptyNote>
            ) : (
              drawer.map((till) => (
                <div
                  key={till.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5"
                >
                  <div className="grid gap-0.5">
                    <span className="text-sm font-medium">
                      {till.register}
                      {till.terminal ? <span className="text-muted-foreground"> · {till.terminal}</span> : null}
                    </span>
                    <span className="text-xs text-muted-foreground">Opened {clockLabel(till.openedAt)}</span>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-semibold tabular-nums">{formatMoneyString(till.expectedCash)}</p>
                    <p className="text-xs text-muted-foreground">
                      {/* "Not counted" is not "zero": the figure stays unknown until somebody
                          counts, and saying 0 would invite a variance that does not exist. */}
                      {till.countedCash === null
                        ? `Cash sales ${formatMoneyString(till.cashSales)} · not yet counted`
                        : `Counted ${formatMoneyString(till.countedCash)}`}
                    </p>
                  </div>
                </div>
              ))
            )}
          </PanelBody>
        </Panel>

        {/* Stock alerts */}
        <Panel>
          <PanelHeader
            title="Stock alerts"
            description="At or below their reorder point at this branch."
            action={<PanelLink href="/inventory/low-stock">All {stockAlerts.count}</PanelLink>}
          />
          <PanelBody className="p-4 pt-3">
            {stockAlerts.items.length === 0 ? (
              <EmptyNote>Nothing at or below its reorder point.</EmptyNote>
            ) : (
              <div className="grid gap-2">
                {stockAlerts.items.map((item) => (
                  <div key={item.sku} className="flex items-center justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{item.productName}</p>
                      <p className="font-mono text-xs text-muted-foreground">{item.sku}</p>
                    </div>
                    <div className="text-right tabular-nums">
                      <p className="font-medium">{item.onHand}</p>
                      <p className="text-xs text-muted-foreground">reorder at {item.reorderPoint}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </PanelBody>
        </Panel>
      </div>

      {/* Latest receipts */}
      <Panel>
        <PanelHeader title="Latest receipts" action={<PanelLink href="/sales">All sales</PanelLink>} />
        <PanelBody className="p-4 pt-3">
          {recentSales.length === 0 ? (
            <EmptyNote>No sales recorded yet.</EmptyNote>
          ) : (
            <div className="grid gap-2">
              {recentSales.map((sale) => (
                <div key={sale.id} className="flex items-center justify-between gap-3 text-sm">
                  <div className="flex min-w-0 items-baseline gap-2">
                    <span className="font-mono text-xs text-muted-foreground">{sale.receiptNo}</span>
                    <span className="truncate text-muted-foreground">{sale.cashier ?? "—"}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <StatusBadge status={sale.status} />
                    <span className="text-xs tabular-nums text-muted-foreground">{clockLabel(sale.at)}</span>
                    <span className="font-semibold tabular-nums">{formatMoneyString(sale.total)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </PanelBody>
      </Panel>
    </div>
  )
}

