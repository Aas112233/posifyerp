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
// WHAT IT CAN AND CANNOT SAY
//   The period and back-date rules used to live in a client module that owned the accounting
//   calendar. That calendar is the server's: a closed month is closed because a row in
//   `accounting_periods` says so, and a back-date window is a role grant. Neither is exposed
//   to a browser today, so this field states the one rule it can prove — the future cannot be
//   posted — and says plainly that the period check happens when the document is saved. A
//   hint that guessed "this month is open" and was wrong would be worse than no hint.
//
//   TODO(backend): no endpoint exposes open accounting periods or the caller's back-date
//   window (`GET /api/v1/accounting/periods`, and `postingWindow` on `/auth/me`). Until one
//   does, the honest statement is "the server decides on save".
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
import { cn } from "@/lib/utils";

/**
 * Which document family is posting. Kept as a prop (and as a union) because the server's
 * back-date rule is per module; nothing here branches on it yet, and pretending it did would
 * be a guard in a form that a direct API call walks straight past.
 */
export type PostingModule = "sales" | "purchasing" | "inventory" | "accounting" | "production";

/**
 * A day that cannot be posted, or null.
 *
 * Only one rule is knowable in the browser: a future day. Everything else about a posting day
 * — the month's state, the role's back-date allowance — is decided by the server inside the
 * document's transaction, so a form that refused it here could refuse a day the server would
 * have accepted.
 */
function futureDay(day: string): string | null {
  const today = localDay();
  return day > today ? "This day has not happened yet — pick today or an earlier one." : null;
}

export function reviewPostingDay(input: { day: string }): { ok: boolean; error?: string; backdated: boolean } {
  const error = futureDay(input.day);
  if (error) return { ok: false, error, backdated: false };
  const today = localDay();
  return { ok: true, backdated: input.day < today };
}

/** The sentence under the field. States the rule that is known and names the one that is not. */
export function describePostingDay(input: { day: string }): string {
  const review = reviewPostingDay(input);
  if (!review.ok) return review.error ?? "This day cannot be posted.";
  return review.backdated
    ? "An earlier day: the server also checks that its accounting period is still open."
    : "Posted to this day's period. A closed month is refused when you save.";
}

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
        // `module` and `actor` are accepted for the day the server publishes its window;
        // nothing on this screen can check them, and a checkbox that looked like it did would
        // be the guard AGENTS.md warns about — one that lives only in a form.
        void module
        void actor
        const review = isDay(day) ? reviewPostingDay({ day }) : null;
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
                {describePostingDay({ day })}
              </p>
            ) : null}
          </>
        );
      }}
    />
  );
}
