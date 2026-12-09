"use client";

import * as React from "react";
import { ArrowDownRightIcon, ArrowUpRightIcon, MinusIcon } from "lucide-react";
import { cn, formatCompact, formatCurrency, formatNumber } from "@/lib/utils";

/* -------------------------------------------------------------------------- */
/*  Trend indicator                                                            */
/* -------------------------------------------------------------------------- */

export function DeltaBadge({
  value,
  suffix = "%",
  positiveIsGood = true,
  size = "sm",
  className,
  title,
}: {
  value: number;
  suffix?: string;
  positiveIsGood?: boolean;
  size?: "sm" | "md";
  className?: string;
  title?: string;
}) {
  const flat = Math.abs(value) < 0.05;
  const good = flat ? null : value > 0 === positiveIsGood;
  const Icon = flat ? MinusIcon : value > 0 ? ArrowUpRightIcon : ArrowDownRightIcon;

  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full font-medium tnum tabular-nums",
        size === "sm" ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-1 text-xs",
        flat && "bg-muted text-muted-foreground",
        good === true && "bg-emerald-500/10 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300",
        good === false && "bg-rose-500/10 text-rose-700 dark:bg-rose-400/10 dark:text-rose-300",
        className
      )}
    >
      <Icon className={size === "sm" ? "size-3" : "size-3.5"} aria-hidden />
      <span>
        {flat ? "0" : Math.abs(value).toFixed(1)}
        {suffix}
      </span>
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/*  Sparkline                                                                  */
/* -------------------------------------------------------------------------- */

export function Sparkline({
  values,
  color = "var(--color-chart-1)",
  width = 84,
  height = 30,
  className,
  ariaLabel,
}: {
  values: number[];
  color?: string;
  width?: number;
  height?: number;
  className?: string;
  ariaLabel?: string;
}) {
  const rawId = React.useId();
  const gradientId = `spark-${rawId.replace(/[^a-zA-Z0-9]/g, "")}`;
  const safe = values.length > 1 ? values : [0, 0];
  const min = Math.min(...safe);
  const max = Math.max(...safe);
  const span = max - min || 1;
  const stepX = width / (safe.length - 1);
  const points = safe.map((value, index) => {
    const x = index * stepX;
    const y = height - 3 - ((value - min) / span) * (height - 8);
    return [x, y] as const;
  });
  const line = points.map(([x, y], index) => `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `${line} L${width},${height} L0,${height} Z`;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={cn("overflow-visible", className)}
      role="img"
      aria-label={ariaLabel ?? "Trend sparkline"}
      focusable="false"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.28} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradientId})`} />
      <path d={line} fill="none" stroke={color} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={points[points.length - 1][0]} cy={points[points.length - 1][1]} r={2.2} fill={color} />
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/*  Segmented control                                                          */
/* -------------------------------------------------------------------------- */

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className,
  size = "sm",
}: {
  options: { value: T; label: string; hint?: string }[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
  size?: "sm" | "md";
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex items-center gap-0.5 rounded-lg bg-muted p-0.5 ring-1 ring-foreground/[0.04]",
        className
      )}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            title={option.hint}
            onClick={() => onChange(option.value)}
            className={cn(
              "rounded-[7px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
              size === "sm" ? "px-2.5 py-1 text-[11.5px]" : "px-3 py-1.5 text-xs",
              active
                ? "bg-card text-foreground shadow-[var(--shadow-xs)]"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Chart tooltip                                                              */
/* -------------------------------------------------------------------------- */

export type TooltipRow = {
  name?: string | number;
  value?: number | string;
  color?: string;
  dataKey?: string;
  payload?: Record<string, unknown>;
};

export function ChartTooltip({
  active,
  payload,
  label,
  names,
  valueFormat,
  footer,
  heading,
}: {
  active?: boolean;
  payload?: readonly TooltipRow[];
  label?: string | number;
  names?: Record<string, string>;
  valueFormat?: (value: number, key: string) => string;
  footer?: (rows: readonly TooltipRow[]) => React.ReactNode;
  heading?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="min-w-40 rounded-xl border border-border/80 bg-popover/95 p-2.5 text-popover-foreground shadow-[var(--shadow-pop)] backdrop-blur">
      <p className="mb-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
        {heading ?? label}
      </p>
      <div className="space-y-1">
        {payload.map((row) => {
          const numeric = Number(row.value ?? 0);
          const key = String(row.dataKey ?? row.name ?? "");
          return (
            <div key={`${key}-${String(row.name)}`} className="flex items-center justify-between gap-4 text-xs">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <span className="size-2 rounded-full" style={{ background: row.color }} />
                {names?.[key] ?? row.name}
              </span>
              <span className="tnum font-medium tabular-nums">
                {valueFormat ? valueFormat(numeric, key) : formatNumber(numeric)}
              </span>
            </div>
          );
        })}
      </div>
      {footer ? <div className="mt-1.5 border-t border-border/70 pt-1.5 text-[11px]">{footer(payload)}</div> : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Legend with series toggles                                                 */
/* -------------------------------------------------------------------------- */

export function LegendToggle({
  items,
  hidden,
  onToggle,
}: {
  items: { key: string; label: string; color: string; dashed?: boolean }[];
  hidden?: Record<string, boolean>;
  onToggle?: (key: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      {items.map((item) => {
        const isHidden = hidden?.[item.key];
        return (
          <button
            key={item.key}
            type="button"
            aria-pressed={!isHidden}
            onClick={() => onToggle?.(item.key)}
            className={cn(
              "group inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 text-[11.5px] text-muted-foreground transition-opacity hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none",
              isHidden && "opacity-40"
            )}
          >
            <span
              aria-hidden
              className={cn("h-0.5 w-3.5 rounded-full", item.dashed && "opacity-70")}
              style={{
                background: item.dashed
                  ? `repeating-linear-gradient(90deg, ${item.color} 0 3px, transparent 3px 5px)`
                  : item.color,
              }}
            />
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Formatters                                                                 */
/* -------------------------------------------------------------------------- */

export function formatKpi(value: number, format: "currency" | "number" | "percent") {
  if (format === "currency") return Math.abs(value) >= 10_000 ? formatCompact(value) : formatCurrency(value);
  if (format === "percent") return `${value.toFixed(1)}%`;
  return formatNumber(Math.round(value));
}

export function formatAxis(value: number) {
  if (Math.abs(value) >= 1000) return formatCompact(value);
  return formatNumber(Math.round(value));
}

export function formatCompactCurrency(value: number) {
  if (Math.abs(value) >= 1000) return formatCompact(value);
  return formatCurrency(value);
}
