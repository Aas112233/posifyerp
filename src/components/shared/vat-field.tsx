"use client";

// The shared tax control for every form in the app: a VAT type picker backed by the last
// VAT master. Nothing writes a bare percentage any more — the field stores the chosen id
// and echoes that type's rate into the document's taxRate field, which is what the totals
// preview and the printed paper use. The rate is captured at issue time, so editing or
// retiring a type later cannot rewrite documents that already left the counter.
//
// WHY THE LIST IS FETCHED HERE AND NOT PASSED IN: this control appears on a dozen forms,
// including ones opened from a table row that never loaded a VAT list. A prop would have
// meant every host wiring the same request and one of them forgetting, which is how a
// picker ends up silently empty. `useVatTypes` shares one cached read between them.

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
import { useVatTypes, type VatTypeOption } from "@/lib/api/catalog";

/** Which side of trade is choosing: sale forms offer sale/both, purchase forms purchase/both. */
export type VatScope = "sale" | "purchase";

type VatItem = { value: string; label: string };

/**
 * The types a picker may offer, as select items.
 *
 * The label carries the percentage because the id alone ("Standard") does not tell an
 * operator whether 5% or 15% is about to be charged on the document they are typing.
 */
export function vatItems(types: VatTypeOption[], scope: VatScope): VatItem[] {
  return types
    .filter((type) => type.kind === "both" || type.kind === scope)
    .map((type) => ({ value: type.id, label: `${type.name} (${type.rate}%)` }));
}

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
  const { rows: types, loading, error } = useVatTypes();
  const items = vatItems(types, scope);

  /**
   * The rate to echo into the document.
   *
   * The master holds it as a decimal string (`numeric(5,2)`), and the form field it feeds
   * is a number input that the totals preview multiplies by. Reading it back as a number
   * here is a copy of a stored fact, not a computed one: nothing derived from it is ever
   * submitted — the sale and purchase contracts take the type id and the server reprices.
   */
  const rateOf = (id: string): number => {
    const type = types.find((candidate) => candidate.id === id);
    return type ? Number(type.rate) : 0;
  };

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
          disabled={loading || items.length === 0}
          onValueChange={(v) => {
            const id = String(v ?? "");
            onChange(id);
            onBlur();
            // One event, both writes: the totals strip and the submit path read the rate,
            // so it must land the moment the type is picked.
            setValue?.(rateName, rateOf(id) as never);
          }}
        >
          <SelectTrigger
            id={name as string}
            className={cn("w-full", invalid && "border-destructive")}
            aria-invalid={invalid}
          >
            <SelectValue
              placeholder={
                loading
                  ? "Loading VAT types…"
                  : error
                    ? "VAT types unavailable"
                    : items.length === 0
                      ? "No VAT type filed yet"
                      : `Select ${label.toLowerCase()}…`
              }
            />
          </SelectTrigger>
          <SelectContent>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    />
  );
}
