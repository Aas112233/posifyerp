"use client";

// The date field for anything that posts to the ledger.
//
// Posting forms used to set `date: today()` behind the user's back, so a document
// silently took the day it was keyed. That is wrong the first time somebody does
// Friday's paperwork on Monday, and it is unrecoverable later because the business day
// was never asked for. This field asks for it, defaults it to today, and says out loud
// what the two limits are — the month may be closed, and the day may be too far back
// for this person's role — instead of refusing after the submit button is pressed.
//
// The rules live in `lib/data/postings.ts`, and this component only quotes them. That
// is deliberate: the hint under the field, the form's validation and the future API must
// give one answer, and a guard that lives only in a form is one a direct call walks past.
//
// The clock is read in the browser only. `useForm`'s default values are evaluated during
// render, and a Client Component that reads the date while rendering is refused by this
// build (blocking-prerender-current-time-client) — so, exactly like `dueDateFrom()`, the
// server gets an inert empty string and the browser fills the real day.

import * as React from "react";
import type { Control, FieldValues, Path } from "react-hook-form";
import { Input } from "@/components/ui/input";
import { RhfField } from "@/components/shared/form-field";
import { isDay, localDay } from "@/lib/dates";
import { describePostingDay, reviewPostingDay, type PostingModule } from "@/lib/data/postings";
import { cn } from "@/lib/utils";

/** Today, for a form's `defaultValues`. Empty on the server; see the note above. */
export function postingDayDefault(): string {
  if (typeof window === "undefined") return "";
  return localDay();
}

/**
 * A required posting day, bound to the form like any other field, with the period and
 * back-date limits shown underneath as soon as a day is chosen.
 *
 * Validation of the *rules* stays in the form's schema (a `.superRefine` calling
 * `reviewPostingDay`), because zod owns what blocks a submit; this owns what the user
 * sees while choosing.
 */
export function PostingDateField<T extends FieldValues, Name extends Path<T>>({
  control,
  name,
  module,
  actor,
  label = "Posting date",
  className,
}: {
  control: Control<T>;
  name: Name;
  /** Whose permission governs back-dating this document: `sales`, `accounting`, … */
  module: PostingModule;
  /** The staff member posting it, when the form knows. Empty means "assume the limit". */
  actor?: string | null;
  label?: string;
  className?: string;
}) {
  return (
    <RhfField
      control={control}
      name={name}
      label={label}
      required
      className={className}
      render={({ value, onChange, onBlur, invalid }) => {
        const day = typeof value === "string" ? value : "";
        const review = isDay(day) ? reviewPostingDay({ day, module, actor }) : null;
        return (
          <>
            <Input
              id={name}
              type="date"
              value={day}
              max={postingDayDefault() || undefined}
              onBlur={onBlur}
              onChange={(event) => onChange(event.target.value)}
              className={cn("max-w-[220px]", invalid && "border-destructive")}
            />
            {isDay(day) ? (
              <p
                className={
                  review && !review.ok
                    ? "text-xs text-destructive"
                    : review?.backdated
                      ? "text-xs text-amber-700 dark:text-amber-400"
                      : "text-xs text-muted-foreground"
                }
              >
                {describePostingDay({ day, module, actor })}
              </p>
            ) : null}
          </>
        );
      }}
    />
  );
}
