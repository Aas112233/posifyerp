"use client";

// Shared date picker: outline trigger + popover with a month calendar and a
// Quick Select panel (Today / Tomorrow / In 3 days / In a week / In 2 weeks / In a month).
// Values are plain "yyyy-MM-dd" strings, matching native <input type="date">.

import * as React from "react";
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;

function startOfDay(date: Date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function toISODate(date: Date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseISODate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return undefined;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? undefined : startOfDay(date);
}

function addDays(date: Date, days: number) {
  const d = startOfDay(date);
  d.setDate(d.getDate() + days);
  return d;
}

function daysInMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
}

/** "Dec 31" + 1 month = "Jan 31", not "Jan 31 rolled into Mar". */
function addMonthsSafe(date: Date, months: number) {
  const d = startOfDay(date);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  d.setDate(Math.min(day, daysInMonth(d)));
  return d;
}

function firstOfMonth(date: Date) {
  const d = startOfDay(date);
  d.setDate(1);
  return d;
}

function ordinal(n: number) {
  const suffixes = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${suffixes[(v - 20) % 10] ?? suffixes[v] ?? suffixes[0]}`;
}

/** 2026-12-08 -> "December 8th, 2026" */
export function formatLongDate(date: Date) {
  return `${MONTHS[date.getMonth()]} ${ordinal(date.getDate())}, ${date.getFullYear()}`;
}

const QUICK_OPTIONS: { label: string; get: (today: Date) => Date }[] = [
  { label: "Today", get: (today) => today },
  { label: "Tomorrow", get: (today) => addDays(today, 1) },
  { label: "In 3 days", get: (today) => addDays(today, 3) },
  { label: "In a week", get: (today) => addDays(today, 7) },
  { label: "In 2 weeks", get: (today) => addDays(today, 14) },
  { label: "In a month", get: (today) => addMonthsSafe(today, 1) },
];

type CalendarProps = {
  value?: string;
  onSelect: (date: Date) => void;
};

/** Calendar body: days grid + Quick Select, or month/year picker + year grid. */
function DatePickerCalendar({ value, onSelect }: CalendarProps) {
  const today = startOfDay(new Date());
  const selected = value ? parseISODate(value) : undefined;
  // Popup content remounts on open, so this seeds the view from the current value.
  const [viewMonth, setViewMonth] = React.useState(() => firstOfMonth(selected ?? today));
  const [mode, setMode] = React.useState<"days" | "months">("days");

  const viewYear = viewMonth.getFullYear();

  const shift = (delta: number) => {
    if (mode === "months") {
      setViewMonth(new Date(viewYear + delta, viewMonth.getMonth(), 1));
    } else {
      setViewMonth(addMonthsSafe(viewMonth, delta));
    }
  };

  const pickYear = (year: number) => setViewMonth(new Date(year, viewMonth.getMonth(), 1));

  return (
    <>
      <div className="min-w-0 p-3">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex items-center justify-between gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={mode === "days" ? "Previous month" : "Previous year"}
              onClick={() => shift(-1)}
            >
              <ChevronLeftIcon />
            </Button>
            {mode === "days" ? (
              <button
                type="button"
                aria-label="Choose month and year"
                onClick={() => setMode("months")}
                className="rounded-md px-2 py-1 text-sm font-semibold outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                {MONTHS[viewMonth.getMonth()]} {viewYear}
              </button>
            ) : (
              <span className="px-2 py-1 text-sm font-semibold" aria-live="polite">
                {viewYear}
              </span>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={mode === "days" ? "Next month" : "Next year"}
              onClick={() => shift(1)}
            >
              <ChevronRightIcon />
            </Button>
          </div>
          {mode === "days" ? (
            <div className="grid grid-cols-7">
              {WEEKDAYS.map((day) => (
                <div key={day} className="grid h-7 place-items-center text-xs text-muted-foreground/80">
                  {day}
                </div>
              ))}
              {cells(viewMonth).map((date) => {
                const iso = toISODate(date);
                const muted = date.getMonth() !== viewMonth.getMonth();
                const isSelected = selected?.getTime() === date.getTime();
                const isToday = today.getTime() === date.getTime();
                return (
                  <button
                    key={iso}
                    type="button"
                    aria-label={formatLongDate(date)}
                    aria-pressed={isSelected}
                    onClick={() => onSelect(date)}
                    className={cn(
                      "flex size-9 items-center justify-center justify-self-center rounded-lg text-sm tabular-nums transition-colors outline-none",
                      "hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
                      muted && "text-muted-foreground/50 hover:text-accent-foreground",
                      isSelected && "bg-primary font-medium text-primary-foreground hover:bg-primary hover:text-primary-foreground",
                      isToday && !isSelected && "ring-1 ring-primary/60",
                    )}
                  >
                    {date.getDate()}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-1" role="group" aria-label={`Months in ${viewYear}`}>
              {MONTHS.map((month, index) => (
                <button
                  key={month}
                  type="button"
                  onClick={() => {
                    setViewMonth(new Date(viewYear, index, 1));
                    setMode("days");
                  }}
                  className={cn(
                    "flex h-9 items-center justify-center rounded-lg text-sm outline-none transition-colors",
                    "hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
                    index === viewMonth.getMonth() ? "bg-accent font-medium text-accent-foreground" : "text-foreground",
                  )}
                >
                  {month.slice(0, 3)}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <div
        role="group"
        aria-label={mode === "days" ? "Quick select" : "Select year"}
        className="flex w-[220px] flex-col gap-2 border-border/70 border-l p-3 max-sm:border-t max-sm:border-l-0"
      >
        {mode === "days" ? (
          <>
            <p className="text-center text-sm font-semibold">Quick Select</p>
            {QUICK_OPTIONS.map((option) => (
              <Button
                key={option.label}
                type="button"
                variant="outline"
                className="h-9 justify-center"
                onClick={() => onSelect(option.get(startOfDay(new Date())))}
              >
                {option.label}
              </Button>
            ))}
          </>
        ) : (
          <>
            <p className="text-center text-sm font-semibold">Select year</p>
            <div className="grid grid-cols-3 gap-1" role="group" aria-label="Years">
              {Array.from({ length: 12 }, (_, i) => viewYear - 5 + i).map((year) => (
                <button
                  key={year}
                  type="button"
                  aria-pressed={year === viewYear}
                  onClick={() => pickYear(year)}
                  className={cn(
                    "flex h-9 items-center justify-center rounded-lg text-sm tabular-nums outline-none transition-colors",
                    "hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
                    year === viewYear ? "bg-accent font-medium text-accent-foreground" : "text-foreground",
                  )}
                >
                  {year}
                </button>
              ))}
            </div>
            <p className="text-center text-xs text-muted-foreground/70">
              Pick a year, then a month
            </p>
          </>
        )}
      </div>
    </>
  );
}

/** Six fixed weeks so the calendar height never jumps between months. */
function cells(viewMonth: Date) {
  const monthStart = firstOfMonth(viewMonth);
  const gridStart = addDays(monthStart, -monthStart.getDay()); // back to Sunday
  return Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
}

export type DatePickerProps = {
  /** Selected date as "yyyy-MM-dd", or empty/undefined for none. */
  value?: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  id?: string;
  className?: string;
};

export function DatePicker({
  value,
  onChange,
  placeholder = "Pick a date",
  disabled,
  invalid,
  id,
  className,
}: DatePickerProps) {
  const [open, setOpen] = React.useState(false);
  const selected = value ? parseISODate(value) : undefined;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            id={id}
            type="button"
            variant="outline"
            disabled={disabled}
            aria-invalid={invalid}
            aria-expanded={open}
            className={cn(
              "h-8 w-full justify-start gap-2 rounded-lg px-2.5 text-sm font-normal",
              !selected && "text-muted-foreground",
              invalid && "border-destructive",
              className,
            )}
          />
        }
      >
        <CalendarIcon className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{selected ? formatLongDate(selected) : placeholder}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto flex-col gap-0 overflow-hidden p-0 sm:flex-row">
        <DatePickerCalendar
          value={value}
          onSelect={(date) => {
            onChange(toISODate(date));
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
