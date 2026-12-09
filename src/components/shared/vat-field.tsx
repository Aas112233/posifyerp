"use client";

// The shared tax control for every form in the app: a VAT type picker backed
// by the vat master. Nothing writes a bare percentage any more — the field
// stores the chosen id and echoes that type's rate into the document's
// taxRate number, which is what the totals maths and the printed paper use.
// The rate is captured at issue time, so editing or retiring a type later
// cannot rewrite documents that already left the counter.

import * as React from "react";
import type { Control, FieldValues, Path, UseFormSetValue } from "react-hook-form";
import { RhfField } from "@/components/shared/form-field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { vatTypesStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { vatItems, vatRateOf, type VatScope } from "@/lib/data/vat";

export function VatField<T extends FieldValues>({
  control,
  setValue,
  scope,
  name = "vatId" as Path<T>,
  rateName = "taxRate" as Path<T>,
  label = "VAT type",
  description,
  required,
}: {
  control: Control<T>;
  /** Writes the type's percentage into the document's rate field. */
  setValue?: UseFormSetValue<T>;
  /** sale pickers offer sale/both types; purchase pickers offer purchase/both. */
  scope: VatScope;
  /** Id field on the form. Defaults to vatId. */
  name?: Path<T>;
  /** Numeric rate field the percentage is echoed into. Defaults to taxRate. */
  rateName?: Path<T>;
  label?: string;
  description?: string;
  required?: boolean;
}) {
  // Subscribe so a type created on the VAT screen appears in open forms.
  // A reference table of a handful of rows; the cost is that list, once.
  useCollection(vatTypesStore);
  const items = vatItems(scope);
  return (
    <RhfField
      control={control}
      name={name}
      label={label}
      description={description}
      required={required}
      render={({ value, onChange, onBlur, invalid }) => (
        <Select
          items={items}
          value={(value as string) ?? null}
          onValueChange={(v) => {
            const id = String(v ?? "");
            onChange(id);
            onBlur();
            // One event, both writes: the totals strip and the submit path read
            // the rate, so it must land the moment the type is picked.
            setValue?.(rateName, vatRateOf(id) as never);
          }}
        >
          <SelectTrigger
            id={name as string}
            className={cn("w-full", invalid && "border-destructive")}
            aria-invalid={invalid}
          >
            <SelectValue placeholder={`Select ${label.toLowerCase()}…`} />
          </SelectTrigger>
          <SelectContent>
            {items.map((i) => (
              <SelectItem key={i.value} value={i.value}>
                {i.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    />
  );
}
