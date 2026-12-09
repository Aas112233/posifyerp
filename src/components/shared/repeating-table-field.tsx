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
import { cn } from "@/lib/utils";

export type TableColumn = {
  key: string;
  header: string;
  /** Defaults to "text". */
  type?: "text" | "number" | "select";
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
};

type RepeatingTableFieldProps<T extends FieldValues> = {
  control: Control<T>;
  /** Path to the array field, e.g. "productUnits". */
  name: Path<T>;
  columns: TableColumn[];
  /** Row inserted by the add button. Spread per click so rows never share state. */
  emptyRow: Record<string, string | number>;
  addLabel?: string;
  /** Rows that can never be removed. Defaults to 1. */
  minRows?: number;
  /** Shown instead of the table while there are no rows. */
  emptyHint?: string;
};

export function RepeatingTableField<T extends FieldValues>({
  control,
  name,
  columns,
  emptyRow,
  addLabel = "Add row",
  minRows = 1,
  emptyHint,
}: RepeatingTableFieldProps<T>) {
  const { fields, append, remove } = useFieldArray({ control, name: name as never });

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
                {columns.map((col) => (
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
                <TableHead className="w-10" aria-label="Remove" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {fields.map((fieldRow, i) => (
                <TableRow key={fieldRow.id}>
                  <TableCell className="w-10 py-1.5 text-right align-middle text-xs tabular-nums text-muted-foreground">
                    {i + 1}
                  </TableCell>
                  {columns.map((col) => (
                    <TableCell key={col.key} className="py-1.5">
                      <Controller
                        control={control}
                        name={`${name}.${i}.${col.key}` as never}
                        render={({ field, fieldState }) =>
                          col.readOnly ? (
                            <span className="text-sm text-muted-foreground tabular-nums">
                              {String(field.value ?? "").trim() === "" ? "—" : String(field.value)}
                            </span>
                          ) : col.type === "select" ? (
                            <Select
                              items={col.items ?? []}
                              value={(field.value as string) || null}
                              onValueChange={(v) => {
                                field.onChange(v);
                                field.onBlur();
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
                                onChange={(e) =>
                                  field.onChange(
                                    col.type === "number"
                                      ? e.target.value === ""
                                        ? 0
                                        : Number(e.target.value)
                                      : e.target.value,
                                  )
                                }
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
                  <TableCell className="py-1.5 text-right">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="text-muted-foreground"
                      disabled={fields.length <= minRows}
                      onClick={() => remove(i)}
                      aria-label={`Remove row ${i + 1}`}
                      title={
                        fields.length <= minRows
                          ? `Keep at least ${minRows} row${minRows > 1 ? "s" : ""}`
                          : "Remove row"
                      }
                    >
                      <Trash2Icon className="size-3.5" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-fit"
        onClick={() => append({ ...emptyRow } as never)}
      >
        <PlusIcon className="size-3.5" />
        {addLabel}
      </Button>
    </div>
  );
}
