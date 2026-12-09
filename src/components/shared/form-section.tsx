"use client";

// Grouping for the long forms — the document ones especially (purchase invoice,
// purchase order, quotation, sale invoice, goods receipt).
//
// Those forms carry thirty fields between a supplier's name and a note. Written as
// a flat stack of two-column grids they read as one undifferentiated column of
// boxes: nothing tells the eye where the paperwork ends and the money starts, and
// on a 72rem dialog two fields per row leaves most of the width empty. A section
// gives the block a name, and the grid gives short fields the columns they fit in.
//
// Nothing here owns a field: `FieldGrid` only lays out, and every child is still a
// shared `TextInput` / `SelectInput` / `VatField`, so labels, errors and focus keep
// behaving exactly as they do in the rest of the app.

import * as React from "react";
import { cn } from "@/lib/utils";

/** Column counts the document forms actually use, with the breakpoint they need. */
const GRID_COLS = {
  1: "grid-cols-1",
  2: "grid-cols-1 sm:grid-cols-2",
  3: "grid-cols-1 sm:grid-cols-3",
  // Four only makes sense once there is real width; below that it drops to two,
  // which is still one line for a date and a code side by side.
  4: "grid-cols-1 sm:grid-cols-2 xl:grid-cols-4",
} as const;

/**
 * A row of fields that belong together. `cols` is the count at full width; the grid
 * collapses on narrow screens rather than squeezing a date picker to nothing.
 */
export function FieldGrid({
  cols = 2,
  className,
  children,
}: {
  cols?: keyof typeof GRID_COLS;
  className?: string;
  children: React.ReactNode;
}) {
  return <div className={cn("grid items-start gap-4", GRID_COLS[cols], className)}>{children}</div>;
}

/**
 * A named block of a long form. `hint` says what the block decides — the sentence
 * that stops someone filling a document by field order alone — and `aside` is for
 * the one thing that belongs on the right, like a running total.
 */
export function FormSection({
  title,
  hint,
  aside,
  className,
  children,
}: {
  title: string;
  hint?: string;
  aside?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={cn("grid gap-3", className)}>
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b pb-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        {aside && <div className="ml-auto">{aside}</div>}
      </header>
      {children}
    </section>
  );
}
