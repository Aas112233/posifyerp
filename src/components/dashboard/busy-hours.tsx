"use client";

import { ClockIcon } from "lucide-react";
import { Panel, PanelBody, PanelHeader } from "@/components/dashboard/panel";
import { Badge } from "@/components/ui/badge";
import type { DashboardSnapshot } from "@/lib/data/dashboard-analytics";
import { cn } from "@/lib/utils";

const hourLabels = Array.from({ length: 24 }, (_, hour) => {
  if (hour === 0) return "12a";
  if (hour < 12) return `${hour}a`;
  if (hour === 12) return "12p";
  return `${hour - 12}p`;
});

function cellColor(value: number, max: number) {
  if (value === 0) return "color-mix(in oklab, var(--foreground) 4%, transparent)";
  const ratio = Math.min(1, value / Math.max(1, max));
  const alpha = 10 + ratio * 82;
  return `color-mix(in oklab, var(--color-chart-1) ${alpha.toFixed(0)}%, transparent)`;
}

export function BusyHours({ snapshot }: { snapshot: DashboardSnapshot }) {
  const { rows, max, peak } = snapshot.hourly;
  const peakLabel = `${hourLabels[peak.hour]} – ${hourLabels[(peak.hour + 1) % 24]}`;
  const quietest = rows.reduce(
    (best, row) => {
      const index = row.hours.indexOf(Math.min(...row.hours));
      return row.hours[index] < best.value ? { day: row.day, hour: index, value: row.hours[index] } : best;
    },
    { day: rows[0].day, hour: 0, value: Number.POSITIVE_INFINITY }
  );

  return (
    <Panel className="animate-rise">
      <PanelHeader
        icon={<ClockIcon className="size-3.5" aria-hidden />}
        title="Busiest hours"
        description="Order volume by weekday and hour · last 28 days"
        badge={
          <Badge variant="success" className="h-5 px-1.5 text-[10px]">
            Live
          </Badge>
        }
        action={
          <span className="rounded-lg bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
            Peak {peak.day} · {peakLabel}
          </span>
        }
      />

      <PanelBody className="overflow-x-auto pt-3 scroll-thin">
        <div className="min-w-[640px]">
          <div className="grid grid-cols-[34px_repeat(24,minmax(0,1fr))] items-center gap-[3px]">
            <div aria-hidden />
            {hourLabels.map((label, index) => (
              <div
                key={index}
                className={cn(
                  "pb-1 text-center text-[9.5px] text-muted-foreground",
                  index % 3 === 0 ? "opacity-100" : "opacity-0"
                )}
              >
                {label}
              </div>
            ))}
          </div>

          <div role="table" aria-label="Orders per hour by weekday">
            {rows.map((row) => (
              <div
                key={row.day}
                role="row"
                className="grid grid-cols-[34px_repeat(24,minmax(0,1fr))] items-center gap-[3px]"
              >
                <div role="rowheader" className="pr-1 text-right text-[10.5px] font-medium text-muted-foreground">
                  {row.day}
                </div>
                {row.hours.map((count, hour) => {
                  const intensity = count / Math.max(1, max);
                  const isPeak = row.day === peak.day && hour === peak.hour;
                  return (
                    <div
                      key={hour}
                      role="cell"
                      title={`${row.day} ${hourLabels[hour]}: ${count} orders`}
                      aria-label={`${row.day} at ${hourLabels[hour]}: ${count} orders`}
                      className={cn(
                        "h-[22px] rounded-[3px] transition-transform duration-150 hover:scale-[1.12] hover:ring-1 hover:ring-primary/50",
                        isPeak && "ring-2 ring-primary ring-offset-1 ring-offset-card"
                      )}
                      style={{
                        backgroundColor: cellColor(count, max),
                        color: intensity > 0.55 ? "#fff" : "var(--color-muted-foreground)",
                      }}
                    >
                      {intensity > 0.72 ? (
                        <span className="grid h-full place-items-center text-[9px] font-semibold tnum">{count}</span>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-3">
            <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
              <span>Fewer</span>
              <span
                aria-hidden
                className="h-2 w-24 rounded-full"
                style={{
                  background:
                    "linear-gradient(90deg, color-mix(in oklab, var(--color-chart-1) 10%, transparent), color-mix(in oklab, var(--color-chart-1) 92%, transparent))",
                }}
              />
              <span>More orders</span>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Quietest window:{" "}
              <span className="font-medium text-foreground">
                {quietest.day} {hourLabels[quietest.hour]}
              </span>{" "}
              · shift one cashier to {peak.day} evenings.
            </p>
          </div>
        </div>
      </PanelBody>
    </Panel>
  );
}
