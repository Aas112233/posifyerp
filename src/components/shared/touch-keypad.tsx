"use client";

// Touch-first numeric input for the counter. Two pieces:
//
//   NumericKeypad    the big on-screen number pad. It exists because a till has
//                    no keyboard — the OS one pops up, covers the screen and
//                    slows the line down. Tap targets are 60px+, hover is never
//                    the only affordance, and `touch-manipulation` stops the
//                    browser's double-tap zoom from eating the second digit.
//
//   SegmentedDigits  the boxes a digit lands in, one per character, with the
//                    active box underlined. Same pattern as a badge clock: the
//                    cashier reads progress by position, not by reading a string.
//
// Both are shared on purpose: the login gate uses them today, and the shift
// dialogs, cash moves and any later numeric field on the counter can drop them
// in without a redesign.

import { DeleteIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

const TILE =
  "grid h-16 place-items-center rounded-xl border bg-card text-xl font-medium tabular-nums " +
  "transition-colors hover:bg-muted active:bg-muted/70 disabled:pointer-events-none " +
  "disabled:opacity-40 sm:h-[4.25rem] sm:text-2xl select-none touch-manipulation";

export function NumericKeypad({
  onDigit,
  onClear,
  onBackspace,
  disabled,
  className,
}: {
  onDigit: (digit: number) => void;
  onClear: () => void;
  onBackspace: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("grid grid-cols-3 gap-2.5 sm:gap-3", className)}>
      {DIGITS.map((digit) => (
        <button
          key={digit}
          type="button"
          disabled={disabled}
          aria-label={`Digit ${digit}`}
          onClick={() => onDigit(digit)}
          className={TILE}
        >
          {digit}
        </button>
      ))}
      <button
        type="button"
        disabled={disabled}
        onClick={onClear}
        className={cn(TILE, "text-sm font-medium sm:text-base")}
      >
        Clear
      </button>
      <button
        type="button"
        disabled={disabled}
        aria-label="Digit 0"
        onClick={() => onDigit(0)}
        className={TILE}
      >
        0
      </button>
      <button
        type="button"
        disabled={disabled}
        aria-label="Backspace"
        onClick={onBackspace}
        className={TILE}
      >
        <DeleteIcon className="size-5 sm:size-6" />
      </button>
    </div>
  );
}

/**
 * One box per character. `active` puts the underline on the box the next digit
 * will land in; `masked` swaps typed characters for dots, which is what a PIN
 * wants and a user ID does not.
 */
export function SegmentedDigits({
  value,
  length,
  masked,
  active,
  label,
  className,
}: {
  value: string;
  length: number;
  masked?: boolean;
  active?: boolean;
  label: string;
  className?: string;
}) {
  const boxes = Array.from({ length }, (_, i) => i);
  return (
    <div className={cn("grid gap-1.5", className)}>
      <span className="text-sm font-medium">{label}</span>
      <div className="flex gap-1.5 sm:gap-2" role="group" aria-label={label}>
        {boxes.map((i) => {
          const filled = i < value.length;
          const isActive = Boolean(active) && i === Math.min(value.length, length - 1);
          return (
            <div
              key={i}
              aria-hidden
              className={cn(
                "relative grid h-12 flex-1 place-items-center rounded-lg border text-lg font-semibold tabular-nums transition-colors sm:h-14 sm:text-xl",
                isActive ? "border-primary ring-2 ring-primary/30" : "border-border bg-background",
              )}
            >
              {masked ? (filled ? "•" : "") : filled ? value[i] : ""}
              {isActive && (
                <span className="absolute bottom-2 h-0.5 w-6 rounded-full bg-primary" />
              )}
            </div>
          );
        })}
      </div>
      {/* Screen readers get the real value; the boxes are decoration. */}
      <span className="sr-only">
        {label}: {masked ? `${value.length} of ${length} digits entered` : value || "empty"}
      </span>
    </div>
  );
}
