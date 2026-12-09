"use client";

// One cell, several codes. A unit is often labelled more than once — the vendor's
// EAN next to the shop's inner-pack code, a loyalty card, a pallet label — and a
// scanner must find the same stock through any of them. Codes are curated here
// rather than typed into one comma-separated box because each one has to be
// checked for duplicates as it is added: a code that names two products is worse
// than no code at the till.

import * as React from "react";
import { PlusIcon, ScanLineIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/**
 * A cap keeps a unit's code list reviewable and the stored row bounded. The
 * product schema repeats this number so the rule holds on submit, not only here.
 */
export const MAX_BARCODES_PER_UNIT = 20;

export function BarcodeListCell({
  codes,
  onChange,
  takenElsewhere = [],
  invalid,
  errorMessage,
}: {
  /** The codes already stored for this unit, in the order they were added. */
  codes: string[];
  /** Called with a brand-new array; nothing ever mutates the field in place. */
  onChange: (next: string[]) => void;
  /**
   * Codes claimed by the rest of the product and the catalog — the unit's own
   * primary barcode included — so a clash is refused as it is typed rather than
   * at submit, when this popover is already closed.
   */
  takenElsewhere?: string[];
  invalid?: boolean;
  errorMessage?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState("");
  const [problem, setProblem] = React.useState<string | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  // Whitespace never reaches the field: a scanned code often arrives with a
  // trailing space or newline from the reader.
  const own = codes.map((code) => code.trim()).filter((code) => code !== "");
  const full = own.length >= MAX_BARCODES_PER_UNIT;

  function add() {
    const code = draft.trim();
    if (code === "") return;
    if (own.includes(code)) {
      setProblem("That code is already on this unit.");
      return;
    }
    if (takenElsewhere.includes(code)) {
      setProblem("Already used by another unit or product.");
      return;
    }
    if (full) {
      setProblem(`${MAX_BARCODES_PER_UNIT} codes per unit is the limit.`);
      return;
    }
    onChange([...own, code]);
    setDraft("");
    setProblem(null);
    // A scanner types into whatever has focus, so the next code must land in the
    // box the operator just used, not on the Add button that was clicked.
    inputRef.current?.focus();
  }

  return (
    <div className="grid gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant={own.length > 0 ? "outline" : "ghost"}
              size="xs"
              className={cn(
                "w-fit text-muted-foreground data-[popup-open]:text-foreground",
                invalid && "border-destructive text-destructive",
              )}
              aria-label={
                own.length === 0
                  ? "Add barcodes for this unit"
                  : `${own.length} extra barcode${own.length > 1 ? "s" : ""} for this unit`
              }
            />
          }
        >
          <ScanLineIcon />
          {own.length === 0 ? "Add" : `${own.length}`}
        </PopoverTrigger>
        <PopoverContent align="start" className="gap-2">
          <PopoverHeader>
            <PopoverTitle>Extra barcodes for this unit</PopoverTitle>
          </PopoverHeader>

          {own.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No extra codes yet. A scanner finds this unit by any code listed here.
            </p>
          ) : (
            <ul className="grid max-h-44 gap-1 overflow-y-auto">
              {own.map((code, i) => (
                <li
                  key={code}
                  className="flex items-center justify-between gap-2 rounded-md border border-border/60 px-2 py-1"
                >
                  <code className="min-w-0 flex-1 truncate font-mono text-xs">{code}</code>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="text-muted-foreground"
                    aria-label={`Remove ${code}`}
                    onClick={() => onChange(own.filter((_, j) => j !== i))}
                  >
                    <Trash2Icon />
                  </Button>
                </li>
              ))}
            </ul>
          )}

          <div className="flex items-center gap-1.5">
            <Input
              ref={inputRef}
              autoFocus
              value={draft}
              placeholder="Scan or type a code"
              aria-label="New barcode for this unit"
              className="h-7"
              onChange={(e) => {
                setDraft(e.target.value);
                setProblem(null);
              }}
              onKeyDown={(e) => {
                // Enter belongs to this box. Left alone it would bubble to the
                // product form and submit the whole dialog mid-entry.
                if (e.key !== "Enter") return;
                e.preventDefault();
                add();
              }}
            />
            <Button type="button" size="xs" onClick={add} disabled={draft.trim() === "" || full}>
              <PlusIcon />
              Add
            </Button>
          </div>

          {problem ? (
            <p className="text-xs text-destructive">{problem}</p>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              Up to {MAX_BARCODES_PER_UNIT} per unit. A code has to be unique across the catalog.
            </p>
          )}
        </PopoverContent>
      </Popover>

      {/* The cell cannot show what is wrong inside a closed popover, so a
          submit-time complaint from the schema rides underneath it. */}
      {invalid && errorMessage && (
        <span className="text-xs text-destructive">{errorMessage}</span>
      )}
    </div>
  );
}
