"use client";

// A labelled dropdown for a filter bar.
//
// `form-field`'s SelectInput is bound to a react-hook-form control, which is right
// inside a form and wrong for a filter: report filters live in the URL, so their
// state is a string on a query param rather than a field on a record being
// submitted. This is the same trigger and menu without the form in front of it,
// so a filter bar and a form cannot drift apart in look or keyboard behaviour.
//
// "No filter" is an empty string on the outside, because that is what the query
// parameter means. A Base UI select needs a real value for that row, so an
// internal sentinel is translated at the edge and never leaks to a caller.

import * as React from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

const ANY = "__any";

export function FilterSelect({
  label,
  value,
  options,
  onChange,
  allLabel = "All",
  className,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  /** What the "no filter" row reads. "All" for a branch, "All time" for a period. */
  allLabel?: string;
  className?: string;
}) {
  const items = [{ value: ANY, label: allLabel }, ...options];
  // The trigger is a button, not a form control, so it is labelled by id rather
  // than by wrapping everything in a <label> — which would make a click on the
  // caption fire the dropdown a second time.
  const triggerId = `filter-${label.replace(/\W+/g, "-").toLowerCase()}`;

  return (
    <div className={cn("flex min-w-0 flex-col gap-1 text-[11px] font-medium text-muted-foreground", className)}>
      <label htmlFor={triggerId}>{label}</label>
      <Select
        items={items}
        value={value === "" ? ANY : value}
        onValueChange={(next) => onChange(!next || next === ANY ? "" : String(next))}
      >
        <SelectTrigger
          id={triggerId}
          className="h-8 w-auto min-w-[132px] justify-between gap-1.5 rounded-lg bg-card px-2 text-[12.5px] font-normal text-foreground"
        >
          <SelectValue placeholder={allLabel} />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
