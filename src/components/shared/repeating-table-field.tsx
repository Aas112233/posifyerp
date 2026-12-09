"use client";

// Table-shaped repeating rows for one-to-many form sections: the Units, Price
// channel and Threshold tabs of the product form, and anything similar later.
// Column-driven, so a new editor is a config rather than a new component.

import * as React from "react";
import {
  Controller,
  useFieldArray,
  type Control,
  type FieldValues,
  type Path,
} from "react-hook-form";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { BarcodeListCell } from "@/components/shared/barcode-list-cell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn, formatCurrency, roundMoney } from "@/lib/utils";

export type TableColumn = {
  key: string;
  header: string;
  /** Defaults to "text". "barcodes" opens a per-row editor for several codes. */
  type?: "text" | "number" | "select" | "barcodes" | "price";
  placeholder?: string;
  /** Options, for type "select". */
  items?: { value: string; label: string }[];
  step?: string;
  min?: number;
  /** How a read-only renderer should display a number. */
  format?: "currency" | "percent";
  /** Renders the value as static text. For columns owned by another tab. */
  readOnly?: boolean;
  /** Tailwind width class for the column, e.g. "w-28". */
  width?: string;
  /**
   * Set on a price column and the cell becomes the with/without-tax pair:
   * ONE stored value (`taxMode` says whether it is the net or the gross),
   * shown as two typing views that fill each other through this VAT
   * percentage. The rate arrives from the form — the master owns it.
   */
  taxRate?: number;
  taxMode?: "net" | "gross";
  /**
   * On a `price` column: a small % box sits beside the money box and the cell's
   * value is the pair `{ price, discount }` rather than a bare number. Two
   * columns per price list would double a matrix that already runs off the edge.
   */
  percent?: boolean;
};

type RepeatingTableFieldProps<T extends FieldValues> = {
  control: Control<T>;
  /** Path to the array field, e.g. "productUnits". */
  name: Path<T>;
  columns: TableColumn[];
  /** Row inserted by the add button. Copied per click — arrays and all — so rows never share state. */
  emptyRow: Record<string, string | number | string[] | Record<string, unknown>>;
  addLabel?: string;
  /** Rows that can never be removed. Defaults to 1. */
  minRows?: number;
  /**
   * Set false when the rows are owned by another tab — the product form's Price
   * channel and Threshold tabs both edit the Units tab's rows, and an "add" there
   * would create a nameless unit that only the other tab can finish.
   */
  canAdd?: boolean;
  /** Shown instead of the table while there are no rows. */
  emptyHint?: string;
  /**
   * Fired after a cell's value is committed, with the whole row as it stood a
   * beat before. Lets a form autowrite companion columns (picking a unit fills
   * its code) without each editor reaching into the field array itself.
   */
  onValueChange?: (rowIndex: number, key: string, value: string | number, row: Record<string, unknown> | undefined) => void;
  /**
   * Per-row column overrides — the product's base-unit row, for example, is a
   * pick-list while its pack rows are free-form. Same keys and widths across
   * rows, or the columns will not line up.
   */
  columnsFor?: (rowIndex: number) => TableColumn[];
  /** Rows this rejects can never be removed, whatever the row count. */
  canRemove?: (rowIndex: number) => boolean;
  /**
   * Which values on a row count as codes that row owns — a unit's barcode, say.
   * The `barcodes` cell uses them to refuse a clash with the rest of the table as
   * the code is typed, instead of at submit when the editor is closed again.
   */
  codesFor?: (row: Record<string, unknown>) => string[];
};

/**
 * A money cell, blank when there is no price rather than zero.
 *
 * "Not priced on this list" is the normal state of most cells in a price matrix,
 * and a wall of `0.00` reads as a wall of free goods — so zero renders as an empty
 * box and an absent price stays absent. With `percent` the cell also carries the
 * list's own percentage off, which lib/data/pricing.ts applies on the way out; the
 * stored value is then the pair, not the bare number.
 */
function PriceCell({
  value,
  percent,
  step,
  min,
  label,
  invalid,
  errorMessage,
  onChange,
  onBlur,
}: {
  value: unknown;
  percent: boolean;
  step?: string;
  min?: number;
  label: string;
  invalid?: boolean;
  errorMessage?: string;
  onChange: (next: number | { price: number; discount: number }) => void;
  onBlur: () => void;
}) {
  const cell = (value ?? {}) as { price?: number; discount?: number };
  const price = Number(percent ? cell.price : value) || 0;
  const discount = Number(cell.discount) || 0;
  // Zero is the absence of a price here, so it shows as nothing to type over.
  const shown = (n: number) => (n === 0 ? "" : String(n));

  const money = (
    <Input
      type="number"
      step={step ?? "0.01"}
      min={min ?? 0}
      placeholder="—"
      className={cn("h-8 tabular-nums", percent && "min-w-0 flex-1")}
      aria-label={`${label} price`}
      aria-invalid={invalid || undefined}
      value={shown(price)}
      onChange={(e) => {
        const next = e.target.value === "" ? 0 : Number(e.target.value);
        onChange(percent ? { price: next, discount } : next);
      }}
      onBlur={onBlur}
    />
  );

  return (
    <div className="grid gap-1">
      {percent ? (
        <div className="flex items-center gap-1">
          {money}
          <div className="relative w-16 shrink-0">
            <Input
              type="number"
              step="1"
              min={0}
              max={100}
              placeholder="0"
              className="h-8 pr-5 text-xs tabular-nums"
              aria-label={`${label} discount percent`}
              aria-invalid={invalid || undefined}
              value={shown(discount)}
              onChange={(e) => {
                const next = e.target.value === "" ? 0 : Number(e.target.value);
                onChange({ price, discount: next });
              }}
              onBlur={onBlur}
            />
            <span className="pointer-events-none absolute inset-y-0 right-1.5 flex items-center text-[10px] text-muted-foreground">
              %
            </span>
          </div>
        </div>
      ) : (
        money
      )}
      {/* The input already turns red; this says why. */}
      {invalid && <span className="text-xs text-destructive">{errorMessage}</span>}
    </div>
  );
}

export function RepeatingTableField<T extends FieldValues>({
  control,
  name,
  columns,
  emptyRow,
  addLabel = "Add row",
  minRows = 1,
  canAdd = true,
  emptyHint,
  onValueChange,
  columnsFor,
  canRemove,
  codesFor,
}: RepeatingTableFieldProps<T>) {
  const { fields, append, remove } = useFieldArray({ control, name: name as never });

  // The row handed to onValueChange is the field array's state a beat before
  // the edit — exactly what an autowrite rule needs to compare against (was
  // that fraction hand-typed?), and it avoids Control's private value getters.
  const fireChange = (rowIndex: number, key: string, value: string | number) => {
    onValueChange?.(rowIndex, key, value, fields[rowIndex] as Record<string, unknown> | undefined);
  };

  const rowColumns = (rowIndex: number) => columnsFor?.(rowIndex) ?? columns;
  const removable = (rowIndex: number) =>
    (canRemove?.(rowIndex) ?? true) && fields.length > minRows;
  // A table where no row can go — the Price channel tab, whose rows are units made
  // on another tab — drops the column instead of showing a row of dead buttons.
  const anyRemovable = fields.some((_, index) => removable(index));

  // Codes owned by each row, in row order, for the barcode editor's duplicate
  // check. A form has a handful of rows and each holds a handful of codes, so this
  // is a per-render scan of a few strings — nothing to memoise and nothing that
  // belongs in a store.
  const rowCodes = fields.map((row) =>
    codesFor ? codesFor(row as Record<string, unknown>) : [],
  );
  const codesElsewhere = (rowIndex: number) =>
    rowCodes.flatMap((codes, j) => (j === rowIndex ? [] : codes));

  // A shallow spread would hand every appended row the *same* array instance, and
  // two units would silently share one list of barcodes. Plain objects get the
  // same treatment for the same reason — a row's price cells are per-row state.
  const freshRow = () =>
    Object.fromEntries(
      Object.entries(emptyRow).map(([key, value]) => [
        key,
        Array.isArray(value)
          ? [...value]
          : value !== null && typeof value === "object"
            ? { ...(value as Record<string, unknown>) }
            : value,
      ]),
    );

  return (
    <div className="grid gap-2">
      {fields.length === 0 ? (
        emptyHint && (
          <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
            {emptyHint}
          </p>
        )
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                {/* Rows are read out by number ("the second unit is a case"), so
                    the editor shows that number instead of leaving it implied. */}
                <TableHead className="w-10 text-right text-xs">#</TableHead>
                {rowColumns(0).map((col) => (
                  <TableHead
                    key={col.key}
                    className={cn(
                      "text-xs tracking-wide text-muted-foreground uppercase",
                      col.width,
                    )}
                  >
                    {col.header}
                  </TableHead>
                ))}
                {anyRemovable && <TableHead className="w-10" aria-label="Remove" />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {fields.map((fieldRow, i) => (
                <TableRow key={fieldRow.id}>
                  <TableCell className="w-10 py-1.5 text-right align-middle text-xs tabular-nums text-muted-foreground">
                    {i + 1}
                  </TableCell>
                  {rowColumns(i).map((col) => (
                    <TableCell key={col.key} className="py-1.5">
                      <Controller
                        control={control}
                        name={`${name}.${i}.${col.key}` as never}
                        render={({ field, fieldState }) =>
                          col.readOnly ? (
                            <span className="text-sm text-muted-foreground tabular-nums">
                              {String(field.value ?? "").trim() === ""
                                ? "—"
                                : col.format === "currency"
                                  ? formatCurrency(Number(field.value) || 0)
                                  : col.format === "percent"
                                    ? `${field.value}%`
                                    : String(field.value)}
                            </span>
                          ) : col.type === "price" ? (
                            <PriceCell
                              value={field.value}
                              percent={Boolean(col.percent)}
                              step={col.step}
                              min={col.min}
                              label={col.header}
                              invalid={fieldState.invalid}
                              errorMessage={fieldState.error?.message}
                              onChange={(next) => field.onChange(next)}
                              onBlur={field.onBlur}
                            />
                          ) : col.type === "barcodes" ? (
                            <BarcodeListCell
                              codes={Array.isArray(field.value) ? (field.value as string[]) : []}
                              takenElsewhere={codesElsewhere(i)}
                              invalid={fieldState.invalid}
                              errorMessage={fieldState.error?.message}
                              onChange={(next) => {
                                field.onChange(next);
                                field.onBlur();
                              }}
                            />
                          ) : col.type === "number" && col.taxRate !== undefined ? (
                            // The with/without-tax pair: both cells show the one
                            // stored number through the VAT lens, so typing either
                            // rewrites the canonical field and the other follows.
                            // Rounding goes through the master money decimals.
                            (() => {
                              const factor = 1 + (col.taxRate ?? 0) / 100;
                              const grossMode = col.taxMode === "gross";
                              const canonical = Number(field.value) || 0;
                              const net = grossMode ? canonical / factor : canonical;
                              const gross = grossMode ? canonical : canonical * factor;
                              const write = (v: number) => {
                                field.onChange(v);
                                fireChange(i, col.key, v);
                              };
                              return (
                                <div className="grid gap-1">
                                  <div
                                    className="grid grid-cols-2 gap-1 px-0.5 text-[10px] leading-none text-muted-foreground"
                                    aria-hidden
                                  >
                                    <span>untaxed</span>
                                    <span className="text-right">taxed {col.taxRate}%</span>
                                  </div>
                                  <div
                                    className="grid grid-cols-2 gap-1"
                                    title={`Without and with ${col.taxRate}% VAT — typing either fills the other`}
                                  >
                                    <Input
                                      type="number"
                                      step={col.step ?? "0.01"}
                                      min={col.min ?? 0}
                                      placeholder="net"
                                      className="h-8 border-b-blue-400/70 text-xs"
                                      aria-label={`Price without tax, row ${i + 1}`}
                                      value={roundMoney(net)}
                                      onChange={(e) => {
                                        const v = e.target.value === "" ? 0 : Number(e.target.value);
                                        write(grossMode ? roundMoney(v * factor) : roundMoney(v));
                                      }}
                                      onBlur={field.onBlur}
                                      aria-invalid={fieldState.invalid || undefined}
                                    />
                                    <Input
                                      type="number"
                                      step={col.step ?? "0.01"}
                                      min={col.min ?? 0}
                                      placeholder="incl"
                                      className="h-8 border-b-emerald-500/70 text-xs"
                                      aria-label={`Price with tax, row ${i + 1}`}
                                      value={roundMoney(gross)}
                                      onChange={(e) => {
                                        const v = e.target.value === "" ? 0 : Number(e.target.value);
                                        write(grossMode ? roundMoney(v) : roundMoney(v / factor));
                                      }}
                                      onBlur={field.onBlur}
                                      aria-invalid={fieldState.invalid || undefined}
                                    />
                                  </div>
                                  {/* The input already turns red; this says why. */}
                                  {fieldState.invalid && (
                                    <span className="text-xs text-destructive">
                                      {fieldState.error?.message}
                                    </span>
                                  )}
                                </div>
                              );
                            })()
                          ) : col.type === "select" ? (
                            <Select
                              items={col.items ?? []}
                              value={(field.value as string) || null}
                              onValueChange={(v) => {
                                field.onChange(v);
                                field.onBlur();
                                fireChange(i, col.key, v ?? "");
                              }}
                            >
                              <SelectTrigger
                                size="sm"
                                className={cn("w-full", fieldState.invalid && "border-destructive")}
                              >
                                <SelectValue placeholder="Select…" />
                              </SelectTrigger>
                              <SelectContent>
                                {(col.items ?? []).map((item) => (
                                  <SelectItem key={item.value} value={item.value}>
                                    {item.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : (
                            <div className="grid gap-1">
                              <Input
                                type={col.type === "number" ? "number" : "text"}
                                step={col.step}
                                min={col.min}
                                placeholder={col.placeholder}
                                className="h-8"
                                value={(field.value as string | number | undefined) ?? ""}
                                onChange={(e) => {
                                  const next =
                                    col.type === "number"
                                      ? e.target.value === ""
                                        ? 0
                                        : Number(e.target.value)
                                      : e.target.value;
                                  field.onChange(next);
                                  fireChange(i, col.key, next);
                                }}
                                onBlur={field.onBlur}
                                aria-invalid={fieldState.invalid || undefined}
                              />
                              {/* The input already turns red; this says why. */}
                              {fieldState.invalid && (
                                <span className="text-xs text-destructive">
                                  {fieldState.error?.message}
                                </span>
                              )}
                            </div>
                          )
                        }
                      />
                    </TableCell>
                  ))}
                  {anyRemovable && (
                    <TableCell className="py-1.5 text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="text-muted-foreground"
                        disabled={!removable(i)}
                        onClick={() => remove(i)}
                        aria-label={`Remove row ${i + 1}`}
                        title={
                          canRemove && !canRemove(i)
                            ? "This row is fixed"
                            : fields.length <= minRows
                              ? `Keep at least ${minRows} row${minRows > 1 ? "s" : ""}`
                              : "Remove row"
                        }
                      >
                        <Trash2Icon className="size-3.5" />
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {canAdd && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-fit"
          onClick={() => append(freshRow() as never)}
        >
          <PlusIcon className="size-3.5" />
          {addLabel}
        </Button>
      )}
    </div>
  );
}
